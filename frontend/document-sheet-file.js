import {address} from './document-sheet-address.js?v=1';
import {usedRange} from './document-spreadsheet-model.js?v=9';

export function downloadSheetFile(blob,name) {
  const url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}

const marginValues = {normal: '12mm', narrow: '6mm', wide: '20mm'};

export function openPageSetupDialog({editor, sheet, readOnly, onSave, onPrint}) {
  const existing = editor.querySelector('dialog.sheet-page-setup-dialog');
  if (existing?.open) { existing.focus(); return; }
  const setup = {paper: 'A4', orientation: 'landscape', margin: 'normal', scale: 100, gridlines: true, ...(sheet.pageSetup || {})};
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-view-dialog sheet-page-setup-dialog';
  dialog.setAttribute('aria-label', '页面设置');
  dialog.innerHTML = `<header><strong>页面设置</strong><button type="button" data-close aria-label="关闭页面设置">×</button></header>
    <form class="sheet-page-setup-form">
      <label>纸张大小<select name="paper"><option value="A4">A4</option><option value="A3">A3</option><option value="Letter">Letter</option></select></label>
      <label>打印方向<select name="orientation"><option value="landscape">横向</option><option value="portrait">纵向</option></select></label>
      <label>页边距<select name="margin"><option value="normal">常规 (12mm)</option><option value="narrow">窄边距 (6mm)</option><option value="wide">宽边距 (20mm)</option></select></label>
      <label>缩放比例 (%)<input type="number" name="scale" min="50" max="150" step="5" value="${setup.scale}"></label>
      <label class="sheet-page-setup-check"><input type="checkbox" name="gridlines" ${setup.gridlines !== false ? 'checked' : ''}><span>打印网格线</span></label>
      <footer class="sheet-page-setup-actions">
        <button type="button" data-print-now>直接打印</button>
        <button type="submit" class="primary-button">${readOnly ? '确定' : '保存设置'}</button>
      </footer>
    </form>`;
  const form = dialog.querySelector('form');
  form.paper.value = setup.paper;
  form.orientation.value = setup.orientation;
  form.margin.value = setup.margin;
  const readValues = () => ({
    paper: form.paper.value,
    orientation: form.orientation.value,
    margin: form.margin.value,
    scale: Math.max(50, Math.min(150, Math.round(Number(form.scale.value) || 100))),
    gridlines: form.gridlines.checked
  });
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  form.onsubmit = e => {
    e.preventDefault();
    const next = readValues();
    dialog.close();
    onSave?.(next);
  };
  dialog.querySelector('[data-print-now]').onclick = () => {
    const next = readValues();
    dialog.close();
    onSave?.(next);
    onPrint?.(next);
  };
  dialog.addEventListener('close', () => dialog.remove(), {once: true});
  editor.append(dialog);
  dialog.showModal();
}

export async function printWorksheet({editor,sheet,textAt,resolveStyle,visibleRows,appendCharts,notify,pageSetup}) {
  const {lastRow,lastColumn}=usedRange(sheet);
  if((lastRow+1)*(lastColumn+1)>100000){notify('当前打印区域超过十万个单元格，请下载工作簿后设置打印区域');return;}
  const setup = {paper:'A4',orientation:'auto',margin:'normal',scale:100,gridlines:true,...(sheet.pageSetup||{}),...(pageSetup||{})};
  const pageSize = setup.orientation==='auto' ? 'auto' : setup.paper+' '+setup.orientation;
  const pageMargin = marginValues[setup.margin] || '12mm';
  const zoomRule = setup.scale && setup.scale!==100 ? ';zoom:'+(setup.scale/100) : '';
  const cellBorder = setup.gridlines===false ? '0' : '0.5pt solid #bbb';
  const frame=document.createElement('iframe');
  frame.title='打印工作表';frame.setAttribute('aria-hidden','true');
  frame.style.cssText='position:fixed;inset:0 auto auto 0;width:0;height:0;border:0';
  editor.append(frame);
  const doc=frame.contentDocument,style=doc.createElement('style');
  style.textContent='@page{size:'+pageSize+';margin:'+pageMargin+'}body{font:10pt system-ui,sans-serif;print-color-adjust:exact'+zoomRule+'}h1{font-size:14pt}table{border-collapse:collapse;width:100%;table-layout:fixed}td{padding:3pt;border:'+cellBorder+';overflow-wrap:anywhere;white-space:pre-wrap}tr{break-inside:avoid}img{max-width:100%;object-fit:contain}';
  doc.head.append(style);doc.title=sheet.name;
  style.textContent+=' .sheet-print-chart{break-inside:avoid;margin:6mm 0 0}.sheet-print-chart h2{font-size:12pt;margin:0;text-align:center}.sheet-print-chart figure{margin:1mm 0}.sheet-print-chart svg{display:block;width:100%;height:auto;max-height:90mm}.sheet-chart-gridline{stroke:#d4d8dc}.sheet-print-chart svg text{font-size:11px;fill:currentColor}.sheet-print-chart figcaption{display:flex;justify-content:center;gap:4mm;flex-wrap:wrap}.sheet-print-chart figcaption i{display:inline-block;width:2mm;height:2mm;margin-right:1mm}';
  const title=doc.createElement('h1');title.textContent=sheet.name;doc.body.append(title);
  const table=doc.createElement('table');doc.body.append(table);
  const rows=(visibleRows||Array.from({length:lastRow+1},(_,i)=>i)).filter(i=>i<=lastRow&&!sheet.rows?.[i]?.hidden);
  const cols=Array.from({length:lastColumn+1},(_,i)=>i).filter(i=>!sheet.columns?.[i]?.hidden);
  const anchors=new Map(),covered=new Set(),images=[];
  for(const range of sheet.merges||[]){
    const rr=rows.filter(i=>i>=range.s.r&&i<=range.e.r),cc=cols.filter(i=>i>=range.s.c&&i<=range.e.c);
    if(!rr.length||!cc.length)continue;
    const first=address(rr[0],cc[0]);
    anchors.set(first,{rows:rr.length,cols:cc.length,key:address(range.s.r,range.s.c)});
    for(const r of rr)for(const c of cc)if(address(r,c)!==first)covered.add(address(r,c));
  }
  const widths=cols.map(i=>sheet.columns?.[i]?.wpx || (sheet.columns?.[i]?.wch||sheet.columns?.[i]?.width||16)*7+5);
  const total=widths.reduce((sum,w)=>sum+w,0);
  const group=doc.createElement('colgroup');table.append(group);
  for(const width of widths){const col=doc.createElement('col');col.style.width=(100*width/total)+'%';group.append(col);}
  for(const row of rows){
    const tr=table.insertRow();
    const spec=sheet.rows?.[row];
    if(spec?.hpx||spec?.hpt)tr.style.height=(spec.hpx||spec.hpt*4/3)+'px';
    for(const col of cols){
      const key=address(row,col);if(covered.has(key))continue;
      const merge=anchors.get(key),source=merge?.key||key,cell=sheet.cells[source];
      const td=tr.insertCell(),format=resolveStyle(cell);
      if(merge){td.rowSpan=merge.rows;td.colSpan=merge.cols;}
      td.textContent=textAt(source);
      Object.assign(td.style,{color:format.color||'',backgroundColor:format.fill||'',fontWeight:format.bold?'bold':'',
        fontStyle:format.italic?'italic':'',fontFamily:format.fontName||'',textAlign:format.align||(cell?.t==='n'?'right':''),
        textDecoration:[format.underline?'underline':'',format.strike?'line-through':''].join(' ').trim()});
      if(format.fontSize)td.style.fontSize=format.fontSize+'pt';
      if(cell?.picture){
        const img=doc.createElement('img');img.src=cell.picture.data;img.width=cell.picture.width;img.alt=cell.picture.name;
        td.append(img);images.push(img.decode().catch(()=>{}));
      }
    }
  }
  appendCharts?.(doc);
  await Promise.all(images);if(!frame.isConnected)return;
  const win=frame.contentWindow;
  win.addEventListener('afterprint',()=>frame.remove(),{once:true});
  win.focus();win.print();
}
