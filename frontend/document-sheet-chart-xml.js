import {address,position} from './document-sheet-address.js?v=1';
import {chartData,chartRange,rangeText,chartAnchor} from './document-sheet-chart-data.js?v=2';

const docRel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkgRel='http://schemas.openxmlformats.org/package/2006/relationships';
const drawing='http://schemas.openxmlformats.org/drawingml/2006/';
const contentType='application/vnd.openxmlformats-officedocument.drawing';
const prefix='PM-Software spreadsheet chart v1 ';
const decoder=new TextDecoder(),encoder=new TextEncoder();
const parse=text=>new DOMParser().parseFromString(text,'application/xml');
const serialize=node=>new XMLSerializer().serializeToString(node);
const all=(node,tag)=>[...node.getElementsByTagNameNS('*',tag)];
const escape=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const absolute=(r,c)=>address(r,c).replace(/([A-Z]+)(\d+)/,'$$$1$$$2');
const relPath=path=>path.replace(/\/([^/]+)$/,'/_rels/$1.rels');
const resolve=(base,target)=>new URL(target,'https://workbook.invalid/'+base).pathname.slice(1);
const emptyRels=()=>parse('<Relationships xmlns="'+pkgRel+'"/>');

function references(rels,part){
  return new Map(all(rels,'Relationship').filter(n=>n.getAttribute('TargetMode')!=='External')
    .map(n=>[n.getAttribute('Id'),resolve(part,n.getAttribute('Target'))]));
}
function simpleChart(chart,sheet){
  const plot=all(chart,'plotArea')[0];
  if(!plot)return null;
  const graphs=[...plot.children].filter(n=>/Chart$/.test(n.localName));
  if(graphs.length!==1||!['barChart','lineChart','areaChart','pieChart'].includes(graphs[0].localName))return null;
  const graph=graphs[0];
  let type='line';
  if(graph.localName==='barChart'){
    const dir=all(graph,'barDir')[0]?.getAttribute('val');
    if(dir!=='col'&&dir!=='bar')return null;
    type=dir==='bar'?'bar':'column';
  }else if(graph.localName==='areaChart')type='area';
  else if(graph.localName==='pieChart')type='pie';
  const grouping=all(graph,'grouping')[0]?.getAttribute('val');
  if((type==='column'||type==='bar') && grouping && grouping!=='clustered')return null;
  if((type==='line'||type==='area') && grouping && grouping!=='standard')return null;
  if(['externalData','pivotSource','trendline','errBars','multiLvlStrRef','AlternateContent','dLbls','upDownBars'].some(tag=>all(chart,tag).length))return null;
  const rows=all(graph,'ser');
  if(!rows.length)return null;
  function source(ser,part){
    const section=all(ser,part)[0],formula=section&&all(section,'f')[0]?.textContent;
    const split=formula?.lastIndexOf('!');
    if(!formula||split<0)return null;
    let name=formula.slice(0,split);
    if(name.startsWith("'")&&name.endsWith("'"))name=name.slice(1,-1).replaceAll("''","'");
    if(name!==sheet.name)return null;
    const [from,to=from,...extra]=formula.slice(split+1).toUpperCase().replaceAll('$','').split(':');
    const start=position(from),end=position(to);return !extra.length&&start&&end?{start,end}:null;
  }
  let range;
  for(const [index,ser] of rows.entries()){
    const header=source(ser,'tx'),cat=source(ser,'cat'),val=source(ser,'val');
    if(!header||!cat||!val||cat.start.column!==cat.end.column||val.start.column!==val.end.column)return null;
    if(!range)range={top:cat.start.row-1,left:cat.start.column,bottom:cat.end.row,right:cat.start.column+rows.length};
    const col=range.left+index+1;
    if(range.top<0 || cat.start.column!==range.left || cat.start.row!==range.top+1 || cat.end.row!==range.bottom
      || val.start.column!==col || val.start.row!==cat.start.row || val.end.row!==cat.end.row
      || header.start.column!==col || header.end.column!==col || header.start.row!==range.top || header.end.row!==range.top)return null;
  }
  const ref=rangeText(range);return chartRange(ref)?{type,range:ref}:null;
}
export function readSheetCharts(sheet,workbook,path,xml,handled,supportedPictures=new Set()) {
  const drawingTag=all(xml,'drawing')[0];
  if(!drawingTag)return;
  function read(part){const data=workbook.files?.[part]?.content;return data?parse(decoder.decode(data)):null;}
  const wsRels=read(relPath(path));
  if(!wsRels)return;
  const file=references(wsRels,path).get(drawingTag.getAttributeNS(docRel,'id'));
  if(!file)return;
  const wsDrawing=read(file),rels=read(relPath(file));
  if(!wsDrawing||!rels)return;
  const chartPaths=references(rels,file);
  let complete=true;
  for(const anchor of wsDrawing.documentElement.children){
    const picture=all(anchor,'pic')[0];
    const pictureId=picture&&all(picture,'cNvPr')[0]?.getAttribute('id');
    if(pictureId && (supportedPictures.has(pictureId)||supportedPictures.has(Number(pictureId))))continue;
    const props=all(anchor,'cNvPr')[0],marker=props?.getAttribute('descr')||'';
    const chartId=all(anchor,'chart')[0]?.getAttributeNS(docRel,'id'),chartPath=chartPaths.get(chartId);
    const chart=chartPath&&read(chartPath);
    const spec=chart&&simpleChart(chart,sheet);
    if(!spec||workbook.files?.[relPath(chartPath)]||all(anchor,'hlinkClick').length){complete=false;continue;}
    const id=marker.startsWith(prefix)?marker.slice(prefix.length).split(' ')[0]:'chart-import-'+(sheet.charts?.length||0);
    const rawTitle=all(chart,'title')[0],title=rawTitle?all(rawTitle,'t').map(n=>n.textContent).join(''):'';
    (sheet.charts||=[]).push({id,...spec,title:title||'图表 '+((sheet.charts?.length||0)+1),
      source:{xml:serialize(chart),anchor:serialize(anchor),title:title||'图表 '+((sheet.charts?.length||0)+1),type:spec.type}});
    handled.add(chartPath);
  }
  if(complete){handled.add(file);handled.add(relPath(file));}
}

function cache(kind,points,format){
  return '<c:'+kind+'Cache>'+(kind==='num'?'<c:formatCode>'+escape(format||'General')+'</c:formatCode>':'')+'<c:ptCount val="'+points.length+'"/>'
    +points.map((v,i)=>v==null?'':'<c:pt idx="'+i+'"><c:v>'+escape(v)+'</c:v></c:pt>').join('')+'</c:'+kind+'Cache>';
}
function ref(kind,formula,points,format){return '<c:'+kind+'Ref><c:f>'+escape(formula)+'</c:f>'+cache(kind,points,format)+'</c:'+kind+'Ref>';}
function chartXML(sheet,chart,range,data,cell) {
  const name="'"+sheet.name.replaceAll("'","''")+"'!";
  const formula=(col,start,end)=>name+absolute(start,col)+(end==null?'':':'+absolute(end,col));
  const categories=data.labels.map((_,i)=>cell(address(range.top+i+1,range.left)));
  const numeric=categories.some(item=>item?.t==='n')&&categories.every(item=>item?.v==null||item.t==='n');
  const cat=ref(numeric?'num':'str',formula(range.left,range.top+1,range.bottom),numeric?categories.map(item=>item?.v):data.labels,categories.find(item=>item?.z)?.z);
  const series=data.series.map(({name,points},index)=>{
    const column=range.left+index+1;
    return '<c:ser><c:idx val="'+index+'"/><c:order val="'+index+'"/><c:tx>'+ref('str',formula(column,range.top),[name])+'</c:tx>'
      +'<c:cat>'+cat+'</c:cat><c:val>'+ref('num',formula(column,range.top+1,range.bottom),points)+'</c:val></c:ser>';
  }).join('');
  const title='<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>'+escape(chart.title)+'</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>';
  if(chart.type==='pie'){
    const firstSeries=data.series.slice(0,1).map(({name,points})=>{
      const column=range.left+1;
      return '<c:ser><c:idx val="0"/><c:order val="0"/><c:tx>'+ref('str',formula(column,range.top),[name])+'</c:tx>'
        +'<c:cat>'+cat+'</c:cat><c:val>'+ref('num',formula(column,range.top+1,range.bottom),points)+'</c:val></c:ser>';
    }).join('');
    return '<c:chartSpace xmlns:c="'+drawing+'chart" xmlns:a="'+drawing+'main"><c:chart>'+title+'<c:plotArea><c:layout/><c:pieChart><c:varyColors val="1"/>'+firstSeries+'</c:pieChart></c:plotArea><c:legend><c:legendPos val="b"/><c:layout/></c:legend><c:plotVisOnly val="1"/></c:chart></c:chartSpace>';
  }
  const isBar=chart.type==='column'||chart.type==='bar';
  const tag=isBar?'barChart':chart.type==='area'?'areaChart':'lineChart';
  const barDir=chart.type==='bar'?'bar':'col';
  const graph='<c:'+tag+'>'+(isBar?'<c:barDir val="'+barDir+'"/><c:grouping val="clustered"/>':'<c:grouping val="standard"/>')
    +series+'<c:axId val="1"/><c:axId val="2"/></c:'+tag+'>';
  function axis(tag,id,side,other){
    return '<c:'+tag+'><c:axId val="'+id+'"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="'+side+'"/>'
      +(tag==='valAx'?'<c:majorGridlines/>':'')+'<c:tickLblPos val="nextTo"/><c:crossAx val="'+other+'"/><c:crosses val="autoZero"/></c:'+tag+'>';
  }
  const catSide=chart.type==='bar'?'l':'b',valSide=chart.type==='bar'?'b':'l';
  return '<c:chartSpace xmlns:c="'+drawing+'chart" xmlns:a="'+drawing+'main"><c:chart>'+title+'<c:plotArea><c:layout/>'+graph
    +axis('catAx',1,catSide,2)+axis('valAx',2,valSide,1)+'</c:plotArea><c:legend><c:legendPos val="b"/><c:layout/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>';
}
function anchorXML(chart,range,idx){
  if(chart.source?.anchor){
    const xml=parse(chart.source.anchor),prop=all(xml,'cNvPr')[0],graph=all(xml,'chart')[0];
    if(prop&&graph){
      prop.setAttribute('id',String(idx+1));graph.setAttributeNS(docRel,'r:id','rId'+(idx+1));
      if(chart.source.title!==chart.title)prop.setAttribute('name',chart.title);
      return serialize(xml.documentElement);
    }
  }
  const {column,row,width,height}=chartAnchor(chart,range,idx);
  return '<xdr:oneCellAnchor><xdr:from><xdr:col>'+column+'</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>'+row+'</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>'
    +'<xdr:ext cx="'+width*9525+'" cy="'+height*9525+'"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="'+(idx+1)+'" name="'+escape(chart.title)+'" descr="'+escape(prefix+chart.id+' '+chart.range)+'"/>'
    +'<xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>'
    +'<a:graphic><a:graphicData uri="'+drawing+'chart"><c:chart r:id="rId'+(idx+1)+'"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>';
}
function retainChartStyle(chart,generated){
  if(!chart.source?.xml||chart.type!==chart.source.type)return generated;
  const old=parse(chart.source.xml),fresh=parse(generated),before=all(old,'ser'),after=all(fresh,'ser');
  for(let i=0;i<Math.min(before.length,after.length);i++){
    for(const tag of ['tx','cat','val']){
      const existing=all(before[i],tag)[0],next=all(after[i],tag)[0];
      if(existing&&next){
        const format=all(existing,'formatCode')[0],newFormat=all(next,'formatCode')[0];
        if(format&&newFormat)newFormat.textContent=format.textContent;
        existing.replaceWith(old.importNode(next,true));
      }
    }
  }
  if(before.length<after.length){
    const last=before.at(-1);last.after(...after.slice(before.length).map(n=>old.importNode(n,true)));
  }else for(const node of before.slice(after.length))node.remove();
  if(chart.title!==chart.source.title){
    const title=all(old,'title')[0],next=old.importNode(all(fresh,'title')[0],true);
    if(title){
      const texts=all(title,'t');
      if(texts.length)texts.forEach((n,i)=>n.textContent=i?'':chart.title);else title.replaceWith(next);
    }else all(old,'chart')[0].prepend(next);
  }
  return serialize(old);
}
export function writeWorkbookCharts(model,output,XLSX,zip) {
  if(!model.order.some(id=>model.sheets[id].charts?.length))return;
  function read(path){const entry=XLSX.CFB.find(zip,'/'+path);return entry?parse(decoder.decode(entry.content)):null;}
  function write(path,value){
    const data=encoder.encode(typeof value==='string'?value:serialize(value)),entry=XLSX.CFB.find(zip,'/'+path);
    if(entry){entry.content=data;entry.size=data.length;}else XLSX.CFB.utils.cfb_add(zip,path,data);
  }
  const types=read('[Content_Types].xml');
  function add(parent,tag,attributes){
    const doc=parent.ownerDocument,node=doc.createElementNS(parent.namespaceURI,tag);
    for(const [k,v] of Object.entries(attributes))node.setAttribute(k,v);
    parent.append(node);return node;
  }
  function override(path,type){add(types.documentElement,'Override',{PartName:'/'+path,ContentType:contentType+type+'+xml'});}
  model.order.forEach((id,idx)=>{
    const sheet=model.sheets[id],charts=(sheet.charts||[]).filter(c=>['column','line'].includes(c.type)&&chartRange(c.range));
    if(!charts.length)return;
    const base='xl/worksheets/sheet'+(idx+1)+'.xml',xml=read(base),rels=read(relPath(base))||emptyRels();
    const file='pm'+(idx+1)+'.xml',drawPath='xl/drawings/'+file,drawRels=emptyRels();
    let rid='rIdPmCharts';while(all(rels,'Relationship').some(r=>r.getAttribute('Id')===rid))rid+='1';
    add(rels.documentElement,'Relationship',{Id:rid,Type:docRel+'/drawing',Target:'../drawings/'+file});
    const node=xml.createElementNS(xml.documentElement.namespaceURI,'drawing');node.setAttributeNS(docRel,'r:id',rid);
    const next=[...xml.documentElement.children].find(el=>['legacyDrawing','legacyDrawingHF','picture','oleObjects','controls','webPublishItems','tableParts','extLst'].includes(el.localName));
    xml.documentElement.insertBefore(node,next||null);
    const anchors=charts.map((chart,i)=>{
      const range=chartRange(chart.range),cell=k=>output.Sheets[sheet.name][k];
      const data=chartData(range,cell,k=>{const value=cell(k);return value?.t==='n'?XLSX.SSF.format(value.z||'General',value.v,{date1904:model.date1904}):String(value?.v??'');});
      const file='pm'+(idx+1)+'-'+(i+1)+'.xml',path='xl/charts/'+file;
      add(drawRels.documentElement,'Relationship',{Id:'rId'+(i+1),Type:docRel+'/chart',Target:'../charts/'+file});
      write(path,retainChartStyle(chart,chartXML(sheet,chart,range,data,cell)));override(path,'ml.chart');
      return anchorXML(chart,range,i);
    }).join('');
    write(drawPath,'<xdr:wsDr xmlns:xdr="'+drawing+'spreadsheetDrawing" xmlns:a="'+drawing+'main" xmlns:c="'+drawing+'chart" xmlns:r="'+docRel+'">'+anchors+'</xdr:wsDr>');
    override(drawPath,'');write(relPath(drawPath),drawRels);write(base,xml);write(relPath(base),rels);
  });
  write('[Content_Types].xml',types);
}
