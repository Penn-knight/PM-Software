import {loadLibrary} from './attachment-document-preview.js?v=20261125-native';
import {address, displayedCell, emptySpreadsheet, importSpreadsheet, mergeSpreadsheetContent, usedRange, workbookFor} from './document-spreadsheet-model.js?v=9';

export function parseWorkbook(raw) {
  const book=JSON.parse(raw);
  if(book?.version!==1 || !Array.isArray(book.order) || !book.order.length ||
    !book.order.every(id=>typeof id==='string' && Object.hasOwn(book.sheets || {},id) &&
      typeof book.sheets[id]?.name==='string' && book.sheets[id].cells && typeof book.sheets[id].cells==='object')) {
    throw new Error('电子表格数据无效');
  }
  return book;
}

function interactive(table) {
  table.contentEditable='false';
  table.tabIndex=0;
  table.setAttribute('role','button');
  table.setAttribute('aria-label','打开电子表格');
  table.title='打开电子表格';
}

// Store only the workbook as inert data. No handlers, URLs or styling are copied
// from pasted HTML; the normal Word sanitizer handles the preview cells.
export function sanitizeSheetBlock(node,out,validate) {
  if(node.tagName!=='TABLE' || !node.hasAttribute('data-word-sheet'))return;
  if(validate){
    try { parseWorkbook(node.dataset.wordSheet); }
    catch { return; } // A pasted table with invalid metadata stays a normal Word table.
  }
  out.dataset.wordSheet=node.dataset.wordSheet;
  interactive(out);
}

function preview(book, minRows, minCols) {
  const id=book.order.find(id=>!book.sheets[id].hidden) || book.order[0];
  const sheet=book.sheets[id],bounds=usedRange(sheet);
  const rows=Math.min(12,Math.max(1,minRows,bounds.lastRow+1));
  const cols=Math.min(9,Math.max(1,minCols,bounds.lastColumn+1));
  let values=sheet.cells;
  const xlsx=globalThis.XLSX;
  if(xlsx && globalThis.XLSX_CALC && Object.values(values).some(cell=>cell.f)){
    values=workbookFor(book,xlsx,globalThis.XLSX_CALC).Sheets[sheet.name];
  }
  const table=document.createElement('table');
  table.dataset.wordSheet=JSON.stringify(book);
  interactive(table);
  const label=document.createElement('th');
  label.colSpan=cols;label.textContent=sheet.name;
  table.insertRow().append(label);
  for(let row=0;row<rows;row++){
    const tr=table.insertRow();
    for(let col=0;col<cols;col++){
      const cell=values[address(row,col)];
      const text=xlsx?displayedCell(cell,xlsx,book.date1904):String(cell?.v ?? '');
      tr.insertCell().textContent=text;
    }
  }
  return table;
}

export async function createSheetBlock(file,rows=3,cols=4) {
  const book=file?await importSpreadsheet(file,await loadLibrary('XLSX','/vendor/xlsx.full.min.js')):emptySpreadsheet();
  return preview(book,rows,cols);
}

export function mountSheetBlocks({page,changed,signal,author}) {
  let active=null;
  async function open(event) {
    if(event.type==='keydown' && !['Enter',' '].includes(event.key))return;
    const source=event.target.closest?.('table[data-word-sheet]');
    if(!source || source.parentElement!==page || active)return;
    event.preventDefault();
    event.stopPropagation();
    const readOnly=!page.isContentEditable;
    const id=source.dataset.blockId;
    let original=source.dataset.wordSheet,controller,timer,dirty=false,disposed=false;
    const dialog=document.createElement('dialog');
    dialog.setAttribute('aria-label','文档内嵌电子表格');
    dialog.style.cssText='padding:0;width:90vw;max-width:100vw;height:84dvh;max-height:100dvh;overflow:hidden;box-sizing:border-box;border:1px solid var(--border,#dee0e3);border-radius:8px';
    const layout=document.createElement('div');
    layout.style.cssText='height:100%;display:grid;grid-template-rows:auto minmax(0,1fr)';
    const bar=document.createElement('header');
    bar.style.cssText='display:flex;align-items:center;gap:12px;padding:8px 12px;border-bottom:1px solid var(--border,#dee0e3)';
    const title=document.createElement('strong');title.textContent='电子表格';
    const status=document.createElement('span');
    status.setAttribute('role','status');status.style.flex='1';
    const close=document.createElement('button');
    close.type='button';close.className='ghost-button';close.textContent='关闭';
    const stage=document.createElement('div');stage.style.minHeight='0';
    bar.append(title,status,close);layout.append(bar,stage);dialog.append(layout);
    active=dialog;page.closest('.word-workspace').append(dialog);dialog.showModal();
    function current() {
      return [...page.children].find(el=>el.hasAttribute('data-word-sheet') && el.dataset.blockId===id);
    }
    function flush() {
      clearTimeout(timer);
      if(!controller || !dirty || readOnly)return true;
      const block=current();
      if(!block || !page.isContentEditable){
        status.textContent='文档已变更。可通过表格菜单下载工作簿。';return false;
      }
      try {
        let value=controller.getContent();
        if(block.dataset.wordSheet!==original){
          const merged=mergeSpreadsheetContent(parseWorkbook(original),value,parseWorkbook(block.dataset.wordSheet));
          if(merged.conflict){status.textContent='其他成员修改了相同单元格。可通过表格菜单下载工作簿。';return false;}
          value=merged.content;controller.setContent(value);
        }
        const next=preview(value,block.rows.length-1,block.rows[0]?.cells[0]?.colSpan || 1);
        if(next.dataset.wordSheet!==block.dataset.wordSheet){
          next.dataset.blockId=id;
          block.replaceWith(next);
          changed();
        }
        original=next.dataset.wordSheet;dirty=false;status.textContent='';return true;
      }catch(error){status.textContent=error.message || '保存电子表格失败';return false;}
    }
    function dispose(){
      disposed=true;clearTimeout(timer);controller?.destroy();dialog.remove();active=null;
      signal.removeEventListener('abort',dispose);
    }
    async function finish(){
      if(!flush()){
        const {openMacConfirm}=await import('./mac-dialog.js?v=2');
        if(!await openMacConfirm({title:'关闭电子表格？',message:'当前修改未写入文档。关闭后将放弃这些修改。',cancelText:'继续编辑',confirmText:'放弃修改并关闭',tone:'danger'}))return;
      }
      dispose();current()?.focus({preventScroll:true});
    }
    close.onclick=finish;
    dialog.addEventListener('cancel',e=>{e.preventDefault();e.stopPropagation();void finish();});
    dialog.addEventListener('keydown',e=>{
      e.stopPropagation();
      if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s'){e.preventDefault();flush();}
    });
    signal.addEventListener('abort',dispose,{once:true});
    try {
      const value=parseWorkbook(original);
      const {createSpreadsheetEditor}=await import('./document-spreadsheet.js?v=22');
      if(disposed)return;
      const editor=await createSpreadsheetEditor({root:stage,content:value,readOnly,author,onChange(){
        if(disposed)return;
        dirty=true;clearTimeout(timer);timer=setTimeout(flush,350);
      }});
      if(disposed){editor.destroy();return;}
      controller=editor;
    } catch(error){if(!disposed)status.textContent=error.message || '电子表格加载失败';}
  }
  page.addEventListener('click',open,{signal});
  page.addEventListener('keydown',open,{signal});
}
