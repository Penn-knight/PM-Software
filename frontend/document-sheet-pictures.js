import {position,address,rowLimit,columnLimit} from './document-sheet-address.js?v=1';

const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg='http://schemas.openxmlformats.org/package/2006/relationships';
const drawing='http://schemas.openxmlformats.org/drawingml/2006/';
const parse=value=>new DOMParser().parseFromString(value,'application/xml');
const xmlText=node=>new XMLSerializer().serializeToString(node);
const relsPath=path=>path.replace(/\/([^/]+)$/,'/_rels/$1.rels');
const ns=(node,tag)=>node?.getElementsByTagNameNS('*',tag)[0];
const editLimit=8*1024*1024; // Maximum native JSON accepted by the document editor endpoint.
const pictureSize=p=>p?Number(p.width)>0 && Number(p.height)>0:false;
function base64(data) {
  let binary='';
  for(let i=0;i<data.length;i+=16384)binary+=String.fromCharCode(...data.subarray(i,i+16384));
  return btoa(binary);
}
function imageType(bytes) {
  if(bytes?.[0]===0x89 && bytes[1]===0x50 && bytes[2]===0x4e && bytes[3]===0x47)return 'png';
  if(bytes?.[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff)return 'jpeg';
}
function related(document,base,id) {
  const match=[...(document?.documentElement.children||[])].find(n=>n.getAttribute('Id')===id && n.getAttribute('TargetMode')!=='External');
  if(match)return new URL(match.getAttribute('Target'),'https://xlsx.invalid/'+base).pathname.slice(1);
}

export function readSheetPictures(sheet,book,part,xml) {
  const ids=new Set(),decoder=new TextDecoder();
  function read(path){const bytes=book.files?.[path]?.content;return bytes&&parse(decoder.decode(bytes));}
  const ref=ns(xml,'drawing')?.getAttributeNS(rel,'id');
  if(!ref)return ids;
  const path=related(read(relsPath(part)),part,ref);
  if(!path)return ids;
  const doc=read(path),rels=read(relsPath(path));
  for(const anchor of doc?.documentElement.children||[]){
    const pic=ns(anchor,'pic'),begin=ns(anchor,'from'),ext=ns(anchor,'ext');
    if(!pic || !begin || anchor.localName!=='oneCellAnchor' || !ext)continue;
    // Leave cropped, rotated, offset and other floating drawings in the advanced-original path.
    const props=ns(pic,'cNvPr'),xfrm=ns(pic,'xfrm'),crop=ns(pic,'srcRect');
    if(!props || xfrm?.hasAttribute('rot') || xfrm?.hasAttribute('flipH') || xfrm?.hasAttribute('flipV') || crop?.attributes.length ||
       Number(ns(begin,'colOff')?.textContent) || Number(ns(begin,'rowOff')?.textContent))continue;
    const row=Number(ns(begin,'row')?.textContent),col=Number(ns(begin,'col')?.textContent);
    if(!Number.isInteger(row)||row<0||row>=rowLimit || !Number.isInteger(col)||col<0||col>=columnLimit)continue;
    const key=address(row,col),media=related(rels,path,ns(pic,'blip')?.getAttributeNS(rel,'embed'));
    const data=book.files?.[media]?.content,type=imageType(data);
    if(!type || sheet.cells[key]?.picture || data.length*4/3>=editLimit)continue;
    const picture={name:props.getAttribute('name')||'图片',width:Math.round(Number(ext.getAttribute('cx'))/9525),
      height:Math.round(Number(ext.getAttribute('cy'))/9525),data:'data:image/'+type+';base64,'+base64(data)};
    if(!pictureSize(picture))continue;
    (sheet.cells[key] ||= {t:'z'}).picture=picture;ids.add(props.getAttribute('id'));
  }
  return ids;
}

export function writeWorkbookPictures(model,XLSX,zip) {
  const enc=new TextEncoder(),dec=new TextDecoder();
  const read=path=>{const item=XLSX.CFB.find(zip,'/'+path);return item&&parse(dec.decode(item.content));};
  function write(path,bytes){
    const item=XLSX.CFB.find(zip,'/'+path);
    if(item){item.content=bytes;item.size=bytes.length;}else XLSX.CFB.utils.cfb_add(zip,path,bytes);
  }
  const xml=(path,doc)=>write(path,enc.encode(xmlText(doc)));
  function add(parent,namespace,tag,attrs={}){
    const n=parent.ownerDocument.createElementNS(namespace,tag);parent.append(n);
    for(const [key,value] of Object.entries(attrs))n.setAttribute(key,String(value));
    return n;
  }
  function link(rels,type,target){
    const root=rels.documentElement,used=new Set([...root.children].map(n=>n.getAttribute('Id')));
    let n=1;while(used.has('rIdPic'+n))n++;
    const id='rIdPic'+n;add(root,pkg,'Relationship',{Id:id,Type:rel+'/'+type,Target:target});return id;
  }
  const newRels=()=>parse('<Relationships xmlns="'+pkg+'"/>');
  let types,serial=0;
  model.order.forEach((id,index)=>{
    const pics=Object.entries(model.sheets[id].cells).filter(([,cell])=>pictureSize(cell.picture));
    if(!pics.length)return;
    types ||= read('[Content_Types].xml');
    const part='xl/worksheets/sheet'+(index+1)+'.xml',ws=read(part);
    const wsrels=read(relsPath(part))||newRels();
    let tag=ns(ws,'drawing'),path=tag&&related(wsrels,part,tag.getAttributeNS(rel,'id'));
    if(!path){
      const file='pictures'+(index+1)+'.xml';path='xl/drawings/'+file;
      tag=ws.createElementNS(ws.documentElement.namespaceURI,'drawing');
      tag.setAttributeNS(rel,'r:id',link(wsrels,'drawing','../drawings/'+file));
      const following=[...ws.documentElement.children].find(el=>['legacyDrawing','legacyDrawingHF','picture','oleObjects','controls','webPublishItems','tableParts','extLst'].includes(el.localName));
      ws.documentElement.insertBefore(tag,following||null);xml(part,ws);xml(relsPath(part),wsrels);
      add(types.documentElement,types.documentElement.namespaceURI,'Override',{PartName:'/'+path,ContentType:'application/vnd.openxmlformats-officedocument.drawing+xml'});
    }
    const xdr=drawing+'spreadsheetDrawing',a=drawing+'main',doc=read(path)||parse('<xdr:wsDr xmlns:xdr="'+xdr+'"/>'),rels=read(relsPath(path))||newRels();
    let propId=[...doc.getElementsByTagNameNS('*','cNvPr')].reduce((max,p)=>Math.max(max,Number(p.getAttribute('id'))||0),0);
    for(const [key,{picture}] of pics){
      const match=/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(picture.data);
      if(!match)continue;
      const ext=match[1],media='sheet-picture-'+(++serial)+'.'+ext,point=position(key);
      write('xl/media/'+media,Uint8Array.from(atob(match[2]),c=>c.charCodeAt(0)));
      if(![...types.documentElement.children].some(n=>n.getAttribute('Extension')===ext))add(types.documentElement,types.documentElement.namespaceURI,'Default',{Extension:ext,ContentType:'image/'+ext});
      const anchor=add(doc.documentElement,xdr,'xdr:oneCellAnchor'),start=add(anchor,xdr,'xdr:from');
      for(const [tag,value] of [['col',point.column],['colOff',0],['row',point.row],['rowOff',0]])add(start,xdr,'xdr:'+tag).textContent=value;
      const size={cx:Math.round(picture.width*9525),cy:Math.round(picture.height*9525)};
      add(anchor,xdr,'xdr:ext',size);
      const pic=add(anchor,xdr,'xdr:pic'),nv=add(pic,xdr,'xdr:nvPicPr');
      add(nv,xdr,'xdr:cNvPr',{id:++propId,name:picture.name});add(nv,xdr,'xdr:cNvPicPr');
      const fill=add(pic,xdr,'xdr:blipFill');
      add(fill,a,'a:blip').setAttributeNS(rel,'r:embed',link(rels,'image','../media/'+media));
      add(add(fill,a,'a:stretch'),a,'a:fillRect');
      const shape=add(pic,xdr,'xdr:spPr'),xf=add(shape,a,'a:xfrm');
      add(xf,a,'a:off',{x:0,y:0});add(xf,a,'a:ext',size);
      add(add(shape,a,'a:prstGeom',{prst:'rect'}),a,'a:avLst');add(anchor,xdr,'xdr:clientData');
    }
    xml(path,doc);xml(relsPath(path),rels);
  });
  if(types)xml('[Content_Types].xml',types);
}

export function pickCellPicture({editor,current,key,model,apply,notify}) {
  const sheet=current(),old=sheet.cells[key]?.picture,input=document.createElement('input');
  input.type='file';input.accept='image/png,image/jpeg';
  input.onchange=async()=>{
    const file=input.files[0];if(!file)return;
    try{
      if(file.size*4/3>=editLimit){notify('图片超过文档可保存大小，请缩小后插入');return;}
      const bytes=new Uint8Array(await file.arrayBuffer()),type=imageType(bytes);
      if(!type){notify('请选择 PNG 或 JPEG 图片');return;}
      const data='data:image/'+type+';base64,'+base64(bytes),img=new Image();
      img.src=data;await img.decode();
      if(!editor.isConnected||sheet!==current()||sheet.cells[key]?.picture!==old)return;
      if(new Blob([JSON.stringify(model())]).size+(data.length-(old?.data.length||0))+512>=editLimit){notify('图片与当前表格内容合计超过 8 MB，请缩小图片');return;}
      const ratio=Math.min(1,200/img.naturalWidth,120/img.naturalHeight);
      apply({data,name:file.name,width:Math.max(1,Math.round(img.naturalWidth*ratio)),height:Math.max(1,Math.round(img.naturalHeight*ratio))});
    }catch{notify('图片读取失败，请重新选择 PNG 或 JPEG 图片');}
  };
  input.click();
}
