import {readValidations, writeValidations} from './document-sheet-dropdowns.js?v=4';
import {readFreeze, writeFreeze} from './document-sheet-freeze.js?v=3';
import {readSheetCheckboxes,writeSheetCheckboxes} from './document-sheet-checkbox.js?v=1';
import {excelThread,writeThreads,readThreads} from './document-sheet-threads.js?v=1';
import {readAutoFilter,writeAutoFilter} from './document-sheet-autofilter.js?v=1';
import {readConditions, writeConditions} from './document-sheet-conditions.js?v=3';
import {readSheetCharts,writeWorkbookCharts} from './document-sheet-chart-xml.js?v=3';
import {readSheetPictures,writeWorkbookPictures} from './document-sheet-pictures.js?v=1';

// SheetJS CE handles cell values and number formats. Keep the original Excel
// style table and clone an XF only when an editable style actually changes.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const parse = value => new DOMParser().parseFromString(value, 'application/xml');
const serialize = node => new XMLSerializer().serializeToString(node);
const child = (node, name) => [...(node?.children || [])].find(el => el.localName === name);
const all = (node, name) => [...node.getElementsByTagNameNS('*', name)];
const part = (workbook, key) => workbook.files?.[key]?.content;
const getText = (workbook,key) => {
  const data = part(workbook,key);
  return data ? decoder.decode(data) : '';
};
const xmlNode = (doc, name) => doc.createElementNS(doc.documentElement.namespaceURI, name);
const sheetPath = (base, target) => new URL(target, 'https://xlsx.invalid/' + base).pathname.slice(1);

export function importSpreadsheetStyles(model, workbook, textOf) {
  const chartParts=new Set();
  function isAdvanced(key) {
    if(chartParts.has(key))return false;
    if (!/^xl\/(?:drawings|charts|pivot|externalLinks|tables|vba)/i.test(key) || key.endsWith('/')) return false;
    if (!/\.vml$/i.test(key)) return true;
    // XLSX also stores ordinary cell comments as VML note shapes.
    const shapes = all(parse(getText(workbook,key)), 'shape');
    return !shapes.length || shapes.some(shape => child(shape,'ClientData')?.getAttribute('ObjectType') !== 'Note');
  }
  const styles = getText(workbook, 'xl/styles.xml');
  if (styles) model.styleSheet = styles;
  const theme = getText(workbook, 'xl/theme/theme1.xml');
  if (theme) model.theme = theme;
  const colors = workbookColors(model, styles && parse(styles).documentElement);
  const relationships = all(parse(getText(workbook,'xl/_rels/workbook.xml.rels')), 'Relationship');
  const paths = new Map(relationships.map(el => [el.getAttribute('Id'),sheetPath('xl/workbook.xml',el.getAttribute('Target'))]));
  model.order.forEach((id,index) => {
    const path=paths.get(workbook.Workbook?.Sheets?.[index]?.id) || 'xl/worksheets/sheet'+(index+1)+'.xml';
    const source = getText(workbook,path);
    if (!source) return;
    const sheet = model.sheets[id];
    const xml = parse(source);
    const color = child(child(xml.documentElement,'sheetPr'),'tabColor');
    if (color) {
      const indexed = colors.borderColors[color.getAttribute('indexed')];
      sheet.tabColor = colorValue(color,colors.palette) || (indexed ? '#'+indexed : '');
      if (!color.hasAttribute('rgb') || color.hasAttribute('tint')) {
        sheet.tabColorSource = {value:sheet.tabColor,attributes:{}};
        for (const key of ['auto','indexed','theme','tint','rgb']) {
          if (color.hasAttribute(key)) sheet.tabColorSource.attributes[key] = color.getAttribute(key);
        }
      }
    }
    const pictures=readSheetPictures(sheet,workbook,path,xml);
    readSheetCharts(sheet,workbook,path,xml,chartParts,pictures);
    readValidations(sheet, xml);
    readConditions(sheet, xml, styles);
    readFreeze(sheet, xml);
    readSheetCheckboxes(sheet, xml);
    readThreads(sheet,xml);
    readAutoFilter(sheet,xml,workbook.Sheets[sheet.name],textOf);
    for (const row of all(xml,'row')){
      const index=Number(row.getAttribute('r'))-1,xf=Number(row.getAttribute('s'));
      if(xf&&Number.isInteger(index)&&index>=0&&index<1048576){
        const spec=(sheet.rows||=[])[index]||={};spec.cellFormat={xf};
      }
      if(!row.hasAttribute('ht'))continue;
      const i=Number(row.getAttribute('r'))-1,hpt=Number(row.getAttribute('ht'));
      if(!Number.isInteger(i)||i<0||i>=1048576||!Number.isFinite(hpt)||hpt<0)continue;
      (sheet.rows ||= [])[i]={...sheet.rows?.[i],hpt,hpx:Math.round(hpt*4/3)};
    }
    for(const col of all(xml,'col')){
      const from=Number(col.getAttribute('min'))-1,to=Number(col.getAttribute('max')),xf=Number(col.getAttribute('style'));
      if(xf&&Number.isInteger(from)&&Number.isInteger(to)&&from>=0&&to<=16384){
        for(let i=from;i<to;i++){const spec=(sheet.columns||=[])[i]||={};spec.cellFormat={xf};}
      }
      if(!col.hasAttribute('width'))continue;
      const width=Number(col.getAttribute('width')), start=Number(col.getAttribute('min'))-1, end=Number(col.getAttribute('max'));
      if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<=start||end>16384||!Number.isFinite(width)||width<0)continue;
      for(let i=start;i<end;i++)(sheet.columns ||= [])[i]={...sheet.columns?.[i],width,wpx:Math.round(width*7)};
    }
    for (const cell of all(xml,'c')) {
      const xf = Number(cell.getAttribute('s'));
      if (!xf) continue;
      const key = cell.getAttribute('r');
      if (!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(key)) continue;
      (sheet.cells[key] ||= {t:'z'}).xf = xf;
    }
  });
  if(workbook.keys?.some(isAdvanced))model.hasAdvancedObjects=true;
}

function colorValue(node, palette) {
  if (!node) return '';
  const rgb = node.getAttribute('rgb');
  const key = node.getAttribute('theme');
  let value = rgb ? rgb.slice(-6) : key!==null ? palette[key] : '';
  if (!/^[0-9a-f]{6}$/i.test(value || '')) return '';
  const tint = Number(node.getAttribute('tint'));
  if (tint) {
    value = value.match(/../g).map(hex => {
      const n = parseInt(hex,16);
      return Math.round(tint < 0 ? n*(1+tint) : n+(255-n)*tint).toString(16).padStart(2,'0');
    }).join('');
  }
  return '#'+value;
}

function workbookColors(model,original) {
  const indexed=child(child(original,'colors'),'indexedColors');
  const borderColors=indexed ? [...indexed.children].map(el=>el.getAttribute('rgb')?.slice(-6)) :
    ('000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF '+
     '800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF '+
     '000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 '+
     '3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333').split(' ');
  const scheme = model.theme && all(parse(model.theme),'clrScheme')[0];
  const palette = ['lt1','dk1','lt2','dk2','accent1','accent2','accent3','accent4','accent5','accent6','hlink','folHlink'].map(name=>{
    const color = child(scheme,name)?.firstElementChild;
    return color?.getAttribute('lastClr') || color?.getAttribute('val');
  });
  return {borderColors,palette};
}

export function styleResolver(model) {
  const original = model.styleSheet && parse(model.styleSheet).documentElement;
  const {borderColors,palette}=workbookColors(model,original);
  const cache = new Map();
  return cell => {
    const id = cell?.xf || 0;
    if (!cache.has(id)) {
      const xf = child(original,'cellXfs')?.children[id];
      const font = child(original,'fonts')?.children[Number(xf?.getAttribute('fontId')) || 0];
      const fill = child(original,'fills')?.children[Number(xf?.getAttribute('fillId')) || 0];
      const sourceBorder=child(original,'borders')?.children[Number(xf?.getAttribute('borderId'))||0];
      const border={};
      for(const side of ['left','right','top','bottom']){
        const edge=child(sourceBorder,side) || (side==='left'?child(sourceBorder,'start'):side==='right'?child(sourceBorder,'end'):null);
        const line=edge?.getAttribute('style');
        if(!line || line==='none')continue;
        const color=child(edge,'color'), index=color?.getAttribute('indexed');
        const paletteColor=index!=null && borderColors[Number(index)];
        border[side]={style:line,color:colorValue(color,palette) || (paletteColor?'#'+paletteColor:'')};
      }
      const alignment = child(xf,'alignment');
      const enabled = name => !!child(font,name) && !['0','false'].includes(child(font,name).getAttribute('val'));
      cache.set(id,{
        border:Object.keys(border).length?border:undefined,
        bold: enabled('b'), italic: enabled('i'), underline: enabled('u'), strike: enabled('strike'),
        // The default themed font is controlled by the application's light/dark appearance.
        color: id ? colorValue(child(font,'color'),palette) : '',
        fill: child(fill,'patternFill')?.getAttribute('patternType') === 'solid' ? colorValue(child(child(fill,'patternFill'),'fgColor'),palette) : '',
        align: alignment?.getAttribute('horizontal') || '', wrap: ['1','true'].includes(alignment?.getAttribute('wrapText')),
        vertical: alignment?.getAttribute('vertical') || '',
        wrapMode: xf?.getElementsByTagNameNS('urn:pm-software:spreadsheet:text-flow:1','clip').length?'clip':'overflow',
        fontName: child(font,'name')?.getAttribute('val')||'', fontSize: Number(child(font,'sz')?.getAttribute('val'))||0
      });
    }
    const originalStyle=cache.get(id);
    if(!cell?.style)return originalStyle;
    const resolved={...originalStyle,...cell.style};
    if(cell.style.border && originalStyle.border)resolved.border={...originalStyle.border,...cell.style.border};
    return resolved;
  };
}

function makeStyleWriter(original, generated) {
  const doc = parse(original || serialize(generated));
  const root = doc.documentElement;
  function section(name, before) {
    let collection = child(root,name);
    if (!collection) { collection=xmlNode(doc,name); root.insertBefore(collection,child(root,before)||null); }
    return collection;
  }
  const fonts=section('fonts','fills'), fills=section('fills','borders'), borders=section('borders','cellStyleXfs'), xfs=section('cellXfs','cellStyles');
  const numbers=section('numFmts','fonts');
  const numIds = new Map([...numbers.children].map(n=>[n.getAttribute('formatCode'),Number(n.getAttribute('numFmtId'))]));
  let nextNumId = [...numIds.values()].reduce((max,id)=>Math.max(max,id),163)+1;
  const numByGenerator = new Map();
  for (const num of child(generated,'numFmts')?.children || []) {
    const code=num.getAttribute('formatCode'), originalID=Number(num.getAttribute('numFmtId'));
    if (!numIds.has(code)) {
      const node=doc.importNode(num,true); node.setAttribute('numFmtId',nextNumId);
      numbers.append(node); numIds.set(code,nextNumId++);
    }
    numByGenerator.set(originalID,numIds.get(code));
  }
  const indexers=new Map();
  function add(collection, element) {
    let indices=indexers.get(collection);
    if (!indices) { indices=new Map([...collection.children].map((el,i)=>[serialize(el),i]));indexers.set(collection,indices); }
    const signature=serialize(element);
    if(indices.has(signature))return indices.get(signature);
    const index=collection.children.length;collection.append(element);indices.set(signature,index);return index;
  }
  function replaceChild(parent,tag,newNode) {
    const previous=child(parent,tag);
    if (previous && newNode) previous.replaceWith(newNode);
    else if(previous)previous.remove(); else if(newNode)parent.append(newNode);
  }
  const styleIDs=new Map();
  function indexFor(cell,generatedXF) {
    const genXF=child(generated,'cellXfs')?.children[generatedXF];
    const generatedNumId=Number(genXF?.getAttribute('numFmtId')||0);
    const numId=numByGenerator.get(generatedNumId)??generatedNumId;
    const visual=cell?.style||{};
    const signature=JSON.stringify([cell?.xf||0,numId,visual]);
    if(styleIDs.has(signature))return styleIDs.get(signature);
    const xf=(xfs.children[cell?.xf||0] || xfs.children[0]).cloneNode(true);
    xf.setAttribute('numFmtId',numId);
    if(numId)xf.setAttribute('applyNumberFormat','1');
    if (['bold','italic','underline','strike','color','fontName','fontSize'].some(k=>Object.hasOwn(visual,k))) {
      const font=(fonts.children[Number(xf.getAttribute('fontId'))]||fonts.children[0]).cloneNode(true);
      for(const [key,tag] of [['bold','b'],['italic','i'],['underline','u'],['strike','strike']]) {
        if(Object.hasOwn(visual,key)) replaceChild(font,tag,visual[key]?xmlNode(doc,tag):null);
      }
      if (visual.color) {const color=xmlNode(doc,'color');color.setAttribute('rgb','FF'+visual.color.slice(1).toUpperCase());replaceChild(font,'color',color);}
      for(const [key,tag] of [['fontName','name'],['fontSize','sz']]){
        if(!Object.hasOwn(visual,key))continue;
        const base=child(fonts.children[0],tag);
        const value=visual[key]||base?.getAttribute('val')||(key==='fontSize'?11:'Calibri');
        const node=xmlNode(doc,tag);node.setAttribute('val',value);replaceChild(font,tag,node);
        if(key==='fontName')replaceChild(font,'scheme',null);
      }
      xf.setAttribute('fontId',add(fonts,font));xf.setAttribute('applyFont','1');
    }
    if (Object.hasOwn(visual,'fill')) {
      let id=0;
      if (visual.fill) {
        const fill=xmlNode(doc,'fill'), pattern=xmlNode(doc,'patternFill'), fg=xmlNode(doc,'fgColor'), bg=xmlNode(doc,'bgColor');
        fg.setAttribute('rgb','FF'+visual.fill.slice(1).toUpperCase());bg.setAttribute('indexed','64');
        pattern.setAttribute('patternType','solid');pattern.append(fg,bg);fill.append(pattern);id=add(fills,fill);
      }
      xf.setAttribute('fillId',id);xf.setAttribute('applyFill','1');
    }
    if(visual.border){
      const border=(borders.children[Number(xf.getAttribute('borderId'))]||borders.children[0]||xmlNode(doc,'border')).cloneNode(true);
      const order=['start','end','left','right','top','bottom','diagonal','vertical','horizontal'];
      for(const side of ['left','right','top','bottom']){
        if(!Object.hasOwn(visual.border,side))continue;
        const old=child(border,side) || (side==='left'?child(border,'start'):side==='right'?child(border,'end'):null);
        const edge=xmlNode(doc,old?.localName || side), line=visual.border[side];
        if(line){
          edge.setAttribute('style',line.style);
          if(/^#[0-9a-f]{6}$/i.test(line.color)){
            const color=xmlNode(doc,'color');color.setAttribute('rgb','FF'+line.color.slice(1).toUpperCase());edge.append(color);
          }
        }
        if(old)old.replaceWith(edge);
        else border.insertBefore(edge,[...border.children].find(n=>order.indexOf(n.localName)>order.indexOf(side))||null);
      }
      xf.setAttribute('borderId',add(borders,border));xf.setAttribute('applyBorder','1');
    }
    if (['align','vertical','wrap'].some(key=>Object.hasOwn(visual,key))) {
      const alignment=child(xf,'alignment')||xmlNode(doc,'alignment');
      if (Object.hasOwn(visual,'align')) alignment.setAttribute('horizontal',visual.align||'general');
      if (Object.hasOwn(visual,'vertical')) alignment.setAttribute('vertical',visual.vertical);
      if (Object.hasOwn(visual,'wrap')) alignment.setAttribute('wrapText',visual.wrap?'1':'0');
      if(!alignment.parentNode)xf.insertBefore(alignment,child(xf,'protection')||xf.firstElementChild);
      xf.setAttribute('applyAlignment','1');
    }
    if(Object.hasOwn(visual,'wrapMode')){
      // Excel has a native wrap flag. Its text clipping choice has no standard xf flag.
      const extensions=child(xf,'extLst')||xmlNode(doc,'extLst');
      const uri='{58159DB3-F367-4A8F-A40D-3FF53697A843}';
      for(const ext of [...extensions.children])if(ext.getAttribute('uri')===uri)ext.remove();
      if(visual.wrapMode==='clip'){
        const ext=xmlNode(doc,'ext');ext.setAttribute('uri',uri);
        ext.append(doc.createElementNS('urn:pm-software:spreadsheet:text-flow:1','pm:clip'));
        extensions.append(ext);xf.append(extensions);
      }else if(!extensions.children.length)extensions.remove();
    }
    const id=add(xfs,xf);styleIDs.set(signature,id);return id;
  }
  function dxfFor(ink,fill) {
    let dxfs=child(root,'dxfs');
    if(!dxfs){
      dxfs=xmlNode(doc,'dxfs');
      root.insertBefore(dxfs,[...root.children].find(el=>['tableStyles','colors','extLst'].includes(el.localName))||null);
    }
    const dxf=xmlNode(doc,'dxf');
    function colorNode(tag,value){
      const node=xmlNode(doc,tag);
      node.setAttribute('rgb','FF'+value.slice(1).toUpperCase());
      return node;
    }
    if(ink){
      const font=xmlNode(doc,'font');font.append(colorNode('color',ink));dxf.append(font);
    }
    if(fill){
      const layer=xmlNode(doc,'fill'),pattern=xmlNode(doc,'patternFill');
      pattern.setAttribute('patternType','solid');pattern.append(colorNode('fgColor',fill),colorNode('bgColor',fill));layer.append(pattern);dxf.append(layer);
    }
    const id=add(dxfs,dxf);dxfs.setAttribute('count',dxfs.children.length);return id;
  }
  return { indexFor, dxfFor, xml() {
    for (const group of [numbers,fonts,fills,borders,xfs])group.setAttribute('count',group.children.length);
    return serialize(doc);
  }};
}

export function styledWorkbookBytes(model, output, XLSX, textOf=cell=>cell?XLSX.utils.format_cell(cell,undefined,{date1904:model.date1904}):'') {
  // CE skips type-z cells when serializing. Emit an empty string for styled
  // blanks so they receive an XF, then remove the placeholder in the XML.
  for (const id of model.order) {
    const sheet=model.sheets[id];
    for (const [key,cell] of Object.entries(sheet.cells)) {
      const transcript=excelThread(cell.c);
      if(transcript)output.Sheets[sheet.name][key].c=transcript;
      if (cell.t==='z' && (cell.style || cell.xf || cell.c || cell.z)) Object.assign(output.Sheets[sheet.name][key],{t:'s',v:''});
    }
  }
  const bytes=XLSX.write(output,{type:'array',bookType:'xlsx',compression:true});
  const zip=XLSX.CFB.read(new Uint8Array(bytes),{type:'array'});
  function read(path){return decoder.decode(XLSX.CFB.find(zip,'/'+path).content);}
  function write(path,xml) {
    const data=encoder.encode(xml),entry=XLSX.CFB.find(zip,'/'+path);
    if(entry){entry.content=data;entry.size=data.length;}
    else XLSX.CFB.utils.cfb_add(zip,path,data);
  }
  const styles=makeStyleWriter(model.styleSheet,parse(read('xl/styles.xml')).documentElement);
  const firstVisible=model.order.findIndex(id=>!model.sheets[id].hidden);
  if(firstVisible>0){
    const doc=parse(read('xl/workbook.xml'));
    const root=doc.documentElement,views=child(root,'bookViews') || xmlNode(doc,'bookViews');
    if(!views.parentNode)root.insertBefore(views,child(root,'sheets'));
    const view=child(views,'workbookView') || xmlNode(doc,'workbookView');
    if(!view.parentNode)views.append(view);
    view.setAttribute('activeTab',String(firstVisible));view.setAttribute('firstSheet',String(firstVisible));
    write('xl/workbook.xml',serialize(doc));
  }
  model.order.forEach((id,index)=>{
    const path='xl/worksheets/sheet'+(index+1)+'.xml', xml=parse(read(path)), cells=model.sheets[id].cells;
    const dimensions=model.sheets[id];
    for(const row of all(xml,'row')){
      const spec=dimensions.rows?.[Number(row.getAttribute('r'))-1];
      if (!spec) continue;
      // Preserve fractional source points until the displayed pixel height changes.
      if(spec.cellFormat){row.setAttribute('customFormat','1');row.setAttribute('s',styles.indexFor(spec.cellFormat,0));}
      const {hpt, hpx} = spec;
      let points = hpt;
      if (Number.isFinite(hpx) && Math.round(hpt*4/3) !== hpx) points = hpx*0.75;
      if (Number.isFinite(points)) row.setAttribute('ht',String(points));
    }
    for(const col of all(xml,'col')){
      const spec=dimensions.columns?.[Number(col.getAttribute('min'))-1];
      if (!spec) continue;
      if(spec.cellFormat)col.setAttribute('style',styles.indexFor(spec.cellFormat,0));
      const {width, wpx, wch} = spec;
      let pixels = wpx, units = width;
      if (!Number.isFinite(pixels) && !Number.isFinite(units) && Number.isFinite(wch)) pixels = Math.round(wch*7+5);
      if (Number.isFinite(pixels) && Math.round(width*7) !== pixels) units = Math.round(pixels/7*256)/256;
      if (Number.isFinite(units)) col.setAttribute('width',String(units));
    }
    for (const node of all(xml,'c')) {
      const key=node.getAttribute('r'), cell=cells[key];
      if(!cell)continue;
      const xf=styles.indexFor(cell,Number(node.getAttribute('s'))||0);
      if(xf)node.setAttribute('s',xf);else node.removeAttribute('s');
      if(cell.t==='z'){node.removeAttribute('t');node.replaceChildren();}
    }
    const originalColor=dimensions.tabColorSource;
    const preserveColor=originalColor && dimensions.tabColor===originalColor.value;
    if (preserveColor || /^#[0-9a-f]{6}$/i.test(dimensions.tabColor||'')) {
      const props=child(xml.documentElement,'sheetPr') || xmlNode(xml,'sheetPr');
      if(!props.parentNode)xml.documentElement.prepend(props);
      const color=xmlNode(xml,'tabColor');
      if(preserveColor){
        for(const key of ['auto','indexed','theme','tint','rgb']){
          if(originalColor.attributes?.[key]!=null)color.setAttribute(key,originalColor.attributes[key]);
        }
      }else color.setAttribute('rgb','FF'+dimensions.tabColor.slice(1).toUpperCase());
      props.prepend(color);
    }
    writeConditions(model.sheets[id], xml, styles.dxfFor);
    writeValidations(model.sheets[id], xml);
    writeFreeze(model.sheets[id], xml);
    writeSheetCheckboxes(model.sheets[id],xml);
    writeThreads(model.sheets[id],xml);
    writeAutoFilter(model.sheets[id],xml,output.Sheets[dimensions.name],textOf);
    write(path,serialize(xml));
  });
  write('xl/styles.xml',styles.xml());
  if(model.theme)write('xl/theme/theme1.xml',model.theme);
  writeWorkbookCharts(model,output,XLSX,zip);
  writeWorkbookPictures(model,XLSX,zip);
  return XLSX.CFB.write(zip,{type:'array',fileType:'zip',compression:true});
}

