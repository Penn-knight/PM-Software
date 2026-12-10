import {openMacConfirm} from './mac-dialog.js?v=2';

const hasWords=text=>typeof text==='string' && /\p{L}/u.test(text) && !/^(?:https?:\/\/|mailto:)/i.test(text);
const languageCode=code=>code==='zh-Hant'||/^zh-(?:TW|HK|MO)/i.test(code)?'zh-Hant':code.split('-')[0];

async function localTranslations(texts,target,signal) {
  if(!globalThis.Translator || !globalThis.LanguageDetector)throw new Error('此浏览器未提供本地翻译');
  const detector=await LanguageDetector.create({signal});
  const translators=new Map(), result=new Map();
  try {
    for(const text of texts) {
      signal.throwIfAborted();
      const [detected]=await detector.detect(text,{signal});
      if(!detected?.detectedLanguage || detected.detectedLanguage==='und')throw new Error('无法识别单元格语言');
      const source=languageCode(detected.detectedLanguage);
      const destination=languageCode(target);
      if(source===destination){result.set(text,text);continue;}
      if(!translators.has(source)) {
        const pair={sourceLanguage:source,targetLanguage:destination};
        if(await Translator.availability(pair)==='unavailable')throw new Error('本地模型不支持此语言');
        translators.set(source,await Translator.create({...pair,signal}));
      }
      result.set(text,await translators.get(source).translate(text,{signal}));
    }
    return result;
  } finally {
    detector.destroy();for(const translator of translators.values())translator.destroy();
  }
}

async function projectTranslations(texts,target,context,signal) {
  if(!context?.projectID || !context.request)throw new Error('此设备未提供对应的本地翻译模型。');
  const message=context.blockId?'将向管理员配置的翻译服务发送所选段落。':context.word?'将向管理员配置的翻译服务发送文档正文。':'将向管理员配置的翻译服务发送工作簿中的可见工作表文本。';
  if(!context.translationApproved?.()){
    if(!await openMacConfirm({title:'使用项目翻译服务？',message,confirmText:'翻译',cancelText:'取消'}))return null;
    context.approveTranslation?.();
  }
  signal.throwIfAborted();
  const result=new Map(), path='/api/v1/projects/'+context.projectID+'/documents/'+context.documentID+'/translate';
  for(let i=0;i<texts.length;) {
    const batch=[];let length=0;
    while(i<texts.length && batch.length<64 && (!batch.length || length+texts[i].length<=30000)) {
      const text=texts[i++];length+=text.length;batch.push(text);
    }
    const response=await context.request(path,{method:'POST',body:{target,texts:batch},signal});
    if(!Array.isArray(response?.translations) || response.translations.length!==batch.length ||
       !response.translations.every(t=>typeof t==='string' && t.trim()))throw new Error('翻译服务返回了不完整的译文');
    batch.forEach((text,n)=>result.set(text,response.translations[n]));
  }
  return result;
}

export async function translateDocumentTexts(texts,target,context,signal) {
  try {return await localTranslations(texts,target,signal);}
  catch(error){if(signal.aborted)throw error;return projectTranslations(texts,target,context,signal);}
}

export function sheetTranslationView({getModel,teamContext,refresh,notify}) {
  let translations=new Map(),language='',running;
  async function apply(target) {
    running?.abort();running=new AbortController();
    const {signal}=running;
    if(target==='original') {
      language='';translations.clear();refresh();notify('');return;
    }
    const values=new Set();
    for(const sheet of Object.values(getModel().sheets)) {
      if(sheet.hidden)continue;
      for(const cell of Object.values(sheet.cells)) {
        if(!cell.f && cell.t==='s' && hasWords(cell.v))values.add(cell.v);
      }
    }
    if(!values.size){notify('表格中没有可翻译的文本');return;}
    notify('正在翻译表格…');
    try {
      const texts=[...values];
      const result=await translateDocumentTexts(texts,target,teamContext,signal);
      if(signal.aborted)return;
      if(result){translations=result;language=target;refresh();}
      notify('');
    } catch(error){if(!signal.aborted){notify('');throw error;}}
  }
  return {apply,language:()=>language,
    display:(cell,original)=>!cell?.f && cell?.t==='s' ? translations.get(cell.v)??original : original,
    destroy:()=>running?.abort()};
}
