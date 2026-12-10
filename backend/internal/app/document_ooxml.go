package app

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
)

const (
	relationshipNS       = "http://schemas.openxmlformats.org/package/2006/relationships"
	officeRelationshipNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
	contentTypesNS       = "http://schemas.openxmlformats.org/package/2006/content-types"
	wordNS               = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
	sheetNS              = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
	wordContentType      = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	sheetContentType     = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
)

type nativeDocumentFormat struct {
	kind      string
	extension string
	mime      string
	mainPart  string
	root      xml.Name
}

var wordDocumentFormat = nativeDocumentFormat{"document", ".docx", wordContentType, "word/document.xml", xml.Name{Space: wordNS, Local: "document"}}
var workbookDocumentFormat = nativeDocumentFormat{"spreadsheet", ".xlsx", sheetContentType, "xl/workbook.xml", xml.Name{Space: sheetNS, Local: "workbook"}}

func (format nativeDocumentFormat) blankFile() ([]byte, error) {
	manifest := `<Types xmlns="` + contentTypesNS + `"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/` + format.mainPart + `" ContentType="` + format.mime + `.main+xml"/>`
	rels := `<Relationships xmlns="` + relationshipNS + `"><Relationship Id="rId1" Type="` + officeRelationshipNS + `/officeDocument" Target="` + format.mainPart + `"/></Relationships>`
	type part struct{ name, data string }
	parts := []part{
		{"_rels/.rels", rels},
	}
	if format.kind == "document" {
		parts = append(parts, part{format.mainPart, `<w:document xmlns:w="` + wordNS + `"><w:body><w:p/><w:sectPr/></w:body></w:document>`})
	} else {
		manifest += `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
		parts = append(parts,
			part{format.mainPart, `<workbook xmlns="` + sheetNS + `" xmlns:r="` + officeRelationshipNS + `"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`},
			part{"xl/_rels/workbook.xml.rels", `<Relationships xmlns="` + relationshipNS + `"><Relationship Id="rId1" Type="` + officeRelationshipNS + `/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`},
			part{"xl/worksheets/sheet1.xml", `<worksheet xmlns="` + sheetNS + `"><sheetData/></worksheet>`})
	}
	parts = append(parts, part{"[Content_Types].xml", manifest + "</Types>"})
	var out bytes.Buffer
	pkg := zip.NewWriter(&out)
	for _, part := range parts {
		file, err := pkg.Create(part.name)
		if err != nil {
			return nil, err
		}
		if _, err = io.WriteString(file, xml.Header+part.data); err != nil {
			return nil, err
		}
	}
	if err := pkg.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// Check the declared main part and its root element before replacing an original attachment.
func (format nativeDocumentFormat) validateFile(data []byte) error {
	pkg, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return err
	}
	rels, err := pkg.Open("_rels/.rels")
	if err != nil {
		return err
	}
	defer rels.Close()
	manifest, err := pkg.Open("[Content_Types].xml")
	if err != nil {
		return err
	}
	defer manifest.Close()
	var types struct {
		XMLName xml.Name `xml:"http://schemas.openxmlformats.org/package/2006/content-types Types"`
		Parts   []struct {
			Name string `xml:"PartName,attr"`
			Type string `xml:"ContentType,attr"`
		} `xml:"Override"`
	}
	if err := xml.NewDecoder(io.LimitReader(manifest, 2<<20)).Decode(&types); err != nil {
		return err
	}
	for _, part := range types.Parts {
		if part.Name == "/"+format.mainPart && part.Type == format.mime+".main+xml" {
			file, err := pkg.Open(format.mainPart)
			if err != nil {
				return err
			}
			defer file.Close()
			decoder := xml.NewDecoder(io.LimitReader(file, 1<<20))
			for {
				token, err := decoder.Token()
				if err != nil {
					return err
				}
				if root, ok := token.(xml.StartElement); ok {
					if root.Name != format.root {
						return fmt.Errorf("invalid main document element %q", root.Name.Local)
					}
					return nil
				}
			}
		}
	}
	return errors.New("main document part missing")
}
