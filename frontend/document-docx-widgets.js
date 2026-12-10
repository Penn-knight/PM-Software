import {parseWidget,widgetHTMLContent} from './document-word-widgets.js?v=3';
import {exportTimelineTable} from './document-word-timeline.js?v=1';

function element(tag, text) {
  const item=document.createElement(tag);
  if (text) item.textContent=text;
  return item;
}

export function exportWordWidgets(root) {
  const bookmarks=new Map();
  const widgets=Array.from(root.querySelectorAll('div[data-word-widget]'),block=>({block,model:parseWidget(block.dataset.wordWidget)}));
  if (widgets.some(({model})=>model?.type==='目录导航')) {
    for (const heading of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
      if (heading.textContent.trim() && !heading.closest('[data-word-widget]')) bookmarks.set(heading,'PMDocumentHeading'+(bookmarks.size+1));
    }
  }
  const now=Date.now();
  for (const {block,model} of widgets) {
    const output=element('div');
    if (block.dataset.blockId) output.dataset.blockId=block.dataset.blockId;
    if (!model) { block.replaceWith(output); continue; }
    const {type,title,value}=model;
    if (type==='目录导航') {
      output.append(element('p',type));
      for (const [heading,id] of bookmarks) {
        const line=element('p'),link=element('a',heading.textContent);
        link.setAttribute('href','#'+id);
        line.style.marginLeft=(Number(heading.tagName[1])-1)*12+'pt';
        line.append(link);output.append(line);
      }
    } else if (type==='时间轴') {
      output.append(exportTimelineTable(model));
    } else if (type==='倒计时') {
      output.append(element('p',title || type));
      if (value) {
        const target=new Date(value);
        const minutes=Math.max(0,Math.ceil((target.getTime()-now)/60000));
        output.append(element('p','目标时间 '+target.toLocaleString('zh-CN',{hour12:false,timeZoneName:'short'})));
        output.append(element('p',minutes?'导出时剩余 '+Math.floor(minutes/1440)+' 天 '+Math.floor(minutes%1440/60)+' 小时 '+minutes%60+' 分钟':'导出时已到期'));
      } else {
        output.append(element('p','尚未设置目标时间'));
      }
    } else if (type==='HTML 块') {
      output.append(...widgetHTMLContent(value).childNodes);
    } else if (type==='文本绘图') {
      const code=element('pre',value),marker=element('span');
      marker.dataset.docxTextDrawing='1';
      marker.textContent=JSON.stringify({version:1,title,view:model.view,theme:model.theme});
      code.prepend(marker);output.append(code);
    } else {
      const link=element('a',title || value);
      link.href=value;
      const line=element('p');
      line.append(link);output.append(line);
    }
    block.replaceWith(output);
  }
  return bookmarks;
}
