import {createSheetDialog} from './mac-dialog.js?v=2';

const reasons=['欺诈','违规行为及违禁品','涉政谣言','色情低俗','恐怖暴力','非法宗教活动','引流/骚扰','其他'];
const allowedImages=['image/jpeg','image/png','image/gif','image/webp'];
const element=(tag,text,cls)=>{
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
};
function button(label,cls){
  const b=element('button',label,cls);b.type='button';return b;
}

export function openDocumentReport(send,signal){
  if(signal.aborted)return Promise.resolve(false);
  const {dialog,form,closeBtn,body,footer}=createSheetDialog(document,{kind:'report',title:'举报'});
  let reason='',description='',busy=false;
  const images=[];
  const error=element('p','','mac-sheet-error');error.setAttribute('role','alert');error.hidden=true;
  const message=value=>{error.textContent=value;error.hidden=!value;};
  const cancel=()=>{if(!busy)dialog.close();};
  closeBtn.onclick=cancel;
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  const abort=()=>{if(dialog.open)dialog.close();};

  function showReasons(){
    message('');body.replaceChildren(element('p','请选择举报该文档的理由','report-prompt'));footer.hidden=true;
    for(const item of reasons){
      const row=button(item,'report-reason');
      row.onclick=()=>{reason=item;showForm();dialog.querySelector('[data-report-reason]').focus();};
      body.append(row);
    }
  }

  function showForm(){
    message('');footer.replaceChildren();footer.hidden=false;
    const choose=button(reason,'report-reason report-current');
    choose.dataset.reportReason='';choose.setAttribute('aria-label','举报理由 '+reason);
    choose.onclick=()=>{showReasons();[...body.querySelectorAll('button')].find(b=>b.textContent===reason)?.focus();};
    const reasonLabel=element('div','举报理由','report-label');reasonLabel.append(element('span',' *','report-required'));
    const photoLabel=element('div','补充图片证据（选填）','report-label'),photoCount=element('small','');
    photoLabel.append(photoCount);
    const picker=element('input');picker.type='file';picker.multiple=true;picker.accept=allowedImages.join(',');picker.hidden=true;
    const photos=element('div',undefined,'report-photos');
    const add=button('+','report-add-photo');add.setAttribute('aria-label','添加图片证据');add.onclick=()=>picker.click();
    function renderPhotos(){
      photos.replaceChildren();
      for(const [i,image] of images.entries()){
        const tile=element('div',undefined,'report-photo'),img=element('img');img.src=image.url;img.alt='证据 '+(i+1);
        const remove=button('×','report-remove-photo');remove.setAttribute('aria-label','移除证据 '+(i+1));
        remove.onclick=()=>{URL.revokeObjectURL(image.url);images.splice(i,1);renderPhotos();message('');};
        tile.append(img,remove);photos.append(tile);
      }
      if(images.length<9)photos.append(add);
      photoCount.textContent=images.length+'/9';
    }
    picker.onchange=()=>{
      const picked=[...picker.files];picker.value='';
      if(images.length+picked.length>9){message('最多可添加 9 张图片');return;}
      if(picked.some(file=>!allowedImages.includes(file.type)||!file.size||file.size>5*1024*1024)){
        message('请选择 5 MB 以内的 JPG、PNG、GIF 或 WebP 图片');return;
      }
      for(const file of picked)images.push({file,url:URL.createObjectURL(file)});
      renderPhotos();message('');
    };
    renderPhotos();
    const descLabel=element('label','举报描述（选填）','report-label'),count=element('small'),input=element('textarea');
    input.className='mac-sheet-input';input.id='documentReportDescription';input.value=description;input.rows=4;
    descLabel.htmlFor=input.id;descLabel.append(count);
    input.oninput=()=>{description=[...input.value].slice(0,200).join('');if(input.value!==description)input.value=description;count.textContent=[...description].length+'/200';};input.oninput();
    const back=button('上一步','ghost-button'),submit=button('提交给管理员审核','primary-button');
    back.onclick=choose.onclick;submit.type='submit';
    body.replaceChildren(reasonLabel,choose,photoLabel,picker,photos,descLabel,input,error);footer.append(back,submit);
  }
  form.onsubmit=async event=>{
    event.preventDefault();if(!reason || busy || footer.hidden)return;
    const data=new FormData();data.append('reason',reason);data.append('description',description);
    for(const image of images)data.append('images',image.file);
    busy=true;form.inert=true;form.setAttribute('aria-busy','true');
    try{await send(data);if(dialog.open)dialog.close('submitted');}
    catch(e){if(!signal.aborted)message(e.message||'提交失败，请重试');}
    finally{form.inert=false;form.removeAttribute('aria-busy');busy=false;}
  };
  const result=new Promise(resolve=>dialog.addEventListener('close',()=>{
    signal.removeEventListener('abort',abort);
    images.forEach(image=>URL.revokeObjectURL(image.url));dialog.remove();resolve(dialog.returnValue==='submitted');
  },{once:true}));
  showReasons();document.body.append(dialog);dialog.showModal();signal.addEventListener('abort',abort,{once:true});return result;
}

export async function openDocumentReportDetail(id,request,readImage,current){
  const base='/api/v1/document-reports/'+id,report=await request(base,{cache:'no-store'});
  if(!current())return;
  const {dialog,body,closeBtn,footer}=createSheetDialog(document,{kind:'report',title:'举报详情'});
  dialog.dataset.reportDetail='';
  closeBtn.onclick=()=>dialog.close();footer.hidden=true;
  for(const [label,value] of [['文档',report.file_name],['举报理由',report.reason],['举报描述',report.description]]){
    if(value)body.append(element('strong',label,'report-label'),element('p',value,'report-value'));
  }
  const urls=[],abort=new AbortController();
  dialog.addEventListener('close',()=>{abort.abort();urls.forEach(url=>URL.revokeObjectURL(url));dialog.remove();},{once:true});
  document.body.append(dialog);dialog.showModal();
  if(!report.image_count)return;
  body.append(element('strong','图片证据（'+report.image_count+'）','report-label'));
  for(let i=1;i<=report.image_count;i++){
    const frame=element('div','图片加载中…');body.append(frame);
    readImage(base+'/images/'+i,abort.signal).then(blob=>{
      if(!dialog.open || !current())return;
      const url=URL.createObjectURL(blob);urls.push(url);
      const image=element('img');image.alt='证据 '+i;image.src=url;image.className='report-evidence-image';frame.replaceChildren(image);
    }).catch(()=>{if(dialog.open)frame.textContent='图片暂时无法读取';});
  }
}

