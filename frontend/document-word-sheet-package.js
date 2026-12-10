import {loadLibrary} from './attachment-document-preview.js?v=20261125-native';
import {displayedCell,importSpreadsheet,workbookFor} from './document-spreadsheet-model.js?v=9';
import {styledWorkbookBytes} from './document-spreadsheet-styles.js?v=8';
import {parseWorkbook} from './document-word-sheet-block.js?v=3';

const relations='http://schemas.openxmlformats.org/package/2006/relationships';
const packageType='http://schemas.openxmlformats.org/officeDocument/2006/relationships/package';
const typeNS='http://schemas.openxmlformats.org/package/2006/content-types';
const xlsxMime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const relsFile='word/_rels/document.xml.rels';
const typesFile='[Content_Types].xml';

function readXML(CFB,archive,path) {
  const entry=CFB.find(archive,'/'+path);
  if(!entry)return null;
  return new DOMParser().parseFromString(new TextDecoder().decode(entry.content),'application/xml');
}

function addEntry(root,name,attributes) {
  const el=root.ownerDocument.createElementNS(root.namespaceURI,name);
  for(const [key,value] of Object.entries(attributes))el.setAttribute(key,value);
  root.append(el);
}

// The visible Word table remains readable in clients without an embedded
// spreadsheet editor. A bookmark in its first cell identifies the workbook.
export async function attachSheetPackages(blob,sheetBlocks) {
  const [XLSX,calc,bytes]=await Promise.all([
    loadLibrary('XLSX','/vendor/xlsx.full.min.js'),loadLibrary('XLSX_CALC','/vendor/xlsx-calc.js'),blob.arrayBuffer()
  ]);
  const {CFB}=XLSX,zip=CFB.read(new Uint8Array(bytes),{type:'array'});
  const rels=readXML(CFB,zip,relsFile),types=readXML(CFB,zip,typesFile);
  sheetBlocks.forEach((raw,index)=>{
    const model=parseWorkbook(raw);
    const workbook=workbookFor(model,XLSX,calc);
    const data=styledWorkbookBytes(model,workbook,XLSX,cell=>displayedCell(cell,XLSX,model.date1904));
    const target='embeddings/pm-sheet-'+(index+1)+'.xlsx';
    CFB.utils.cfb_add(zip,'word/'+target,new Uint8Array(data));
    addEntry(rels.documentElement,'Relationship',{Id:'rIdPMEmbeddedSheet'+(index+1),Type:packageType,Target:target});
    addEntry(types.documentElement,'Override',{PartName:'/word/'+target,ContentType:xlsxMime});
  });
  for(const [path,xml] of [[relsFile,rels],[typesFile,types]]){
    const entry=CFB.find(zip,'/'+path);
    entry.content=new TextEncoder().encode(new XMLSerializer().serializeToString(xml));entry.size=entry.content.byteLength;
  }
  return new Blob([CFB.write(zip,{fileType:'zip',type:'array',compression:true})],{type:blob.type});
}

export async function restoreSheetPackages(html,bytes,XLSX) {
  const template=document.createElement('template');template.innerHTML=html;
  const anchors=[...template.content.querySelectorAll('table a[id^="PMEmbeddedSheet"]')];
  if(!anchors.length)return html;
  const {CFB}=XLSX,zip=CFB.read(new Uint8Array(bytes),{type:'array'});
  const rels=readXML(CFB,zip,relsFile)?.documentElement,types=readXML(CFB,zip,typesFile)?.documentElement;
  if(rels?.namespaceURI!==relations || types?.namespaceURI!==typeNS)return html;
  const overrides=new Map([...types.getElementsByTagNameNS(typeNS,'Override')].map(el=>[el.getAttribute('PartName'),el.getAttribute('ContentType')]));
  const targets=new Map([...rels.getElementsByTagNameNS(relations,'Relationship')]
    .filter(el=>el.getAttribute('Type')===packageType && !el.hasAttribute('TargetMode'))
    .map(el=>[el.getAttribute('Id'),el.getAttribute('Target')]));
  for(const anchor of anchors){
    const index=/^PMEmbeddedSheet([1-9]\d*)$/.exec(anchor.id)?.[1];
    if(!index)continue;
    const target=targets.get('rId'+anchor.id);
    if(target!=='embeddings/pm-sheet-'+index+'.xlsx' || overrides.get('/word/'+target)!==xlsxMime)continue;
    const entry=CFB.find(zip,'/word/'+target);
    if(!entry?.content || entry.content[0]!==0x50 || entry.content[1]!==0x4b)continue;
    try{
      const model=await importSpreadsheet(new Blob([entry.content]),XLSX);
      anchor.closest('table').dataset.wordSheet=JSON.stringify(model);
      anchor.remove();
    }catch{
      // Keep the readable table when another application replaces or damages the package.
    }
  }
  return template.innerHTML;
}
