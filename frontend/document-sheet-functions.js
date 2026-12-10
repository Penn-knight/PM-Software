import {openMacConfirm} from './mac-dialog.js?v=2';
import {sheetFunctionCatalog as catalog} from './document-sheet-formula-assist.js?v=2';

const ZERO_ARG_FUNCTIONS = new Set(['TODAY','NOW','PI','RAND','ROW','COLUMN']);

export function openFunctionLibrary({editor,sheet,key,current,change,write,select,point}) {
  const dialog=document.createElement('dialog');
  dialog.className='sheet-view-dialog sheet-function-dialog';dialog.setAttribute('aria-label','插入函数');
  dialog.innerHTML='<form method="dialog"><header><strong>插入函数</strong><button type="button" aria-label="关闭函数库">×</button></header><div class="sheet-function-filters"><select aria-label="函数分类"></select><input type="search" aria-label="搜索函数" placeholder="搜索函数名或用途"></div><select size="8" aria-label="函数列表"></select><label>参数<input aria-label="函数参数" autocomplete="off"></label><output aria-live="polite"></output><footer><button type="button">取消</button><button type="submit">插入函数</button></footer></form>';
  const form=dialog.firstElementChild,categorySelect=form.querySelector('[aria-label="函数分类"]'),search=form.querySelector('[type=search]'),list=form.querySelector('[aria-label="函数列表"]');
  const args=form.querySelector('label input'),preview=form.querySelector('output'),submit=form.querySelector('[type=submit]');
  const categories=[...new Set(catalog.map(row=>row[0]))];
  categorySelect.append(new Option(`全部分类 (${catalog.length})`,''),...categories.map(c=>new Option(c,c)));
  const before=JSON.stringify(sheet.cells[key]);
  function showFormula(){
    preview.textContent=list.value?'='+list.value+'('+args.value+')':'没有匹配的函数';
    submit.disabled=!list.value || (!args.value.trim() && !ZERO_ARG_FUNCTIONS.has(list.value));
  }
  function pick(){args.value=catalog.find(row=>row[1]===list.value)?.[3]??'';showFormula();}
  function filter(){
    const term=search.value.trim().toLowerCase(),pickedCategory=categorySelect.value;
    list.replaceChildren();
    let group;
    for(const [category,name,desc] of catalog){
      if(pickedCategory && category!==pickedCategory)continue;
      if(term && ![category,name,desc].some(text=>text.toLowerCase().includes(term)))continue;
      if(group?.label!==category){
        group=document.createElement('optgroup');group.label=category;list.append(group);
      }
      group.append(new Option(name+' · '+desc,name));
    }
    list.selectedIndex=list.options.length?0:-1;pick();
  }
  categorySelect.onchange=filter;search.oninput=filter;list.onchange=pick;args.oninput=showFormula;
  for(const button of form.querySelectorAll('[type=button]'))button.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  form.onsubmit=async e=>{
    e.preventDefault();if(submit.disabled)return;
    const formula='='+list.value+'('+args.value.trim()+')';
    if(sheet.cells[key]?.v!=null || sheet.cells[key]?.f){
      if(!await openMacConfirm({title:'替换 '+key+' 的内容？',message:'将公式写入当前单元格。',confirmText:'插入函数'}))return;
    }
    if(!editor.isConnected || current()!==sheet || before!==JSON.stringify(sheet.cells[key])){
      preview.textContent='单元格已变更，请关闭后重新选择';submit.disabled=true;return;
    }
    dialog.close();change(()=>write(key,formula));select(point);
  };
  filter();editor.append(dialog);dialog.showModal();search.focus();
}
