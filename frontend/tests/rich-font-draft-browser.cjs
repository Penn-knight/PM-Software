const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const page=await browser.newPage();
 await page.route('**/font-fixture',r=>r.fulfill({contentType:'text/html',body:'<div id="host"><input type="hidden" id="value"><div data-bug-rich-text-toolbar></div><div class="bug-rich-text-editable" data-bug-rich-text-editable></div></div><button id="date">日期</button><button id="blank">空白</button>'}));
 await page.goto('http://localhost:8080/font-fixture');
 await page.evaluate(async()=>{
 const {createBugRichTextEditor}=await import('/bug-rich-text.js');
 const host=document.querySelector('#host'), input=document.querySelector('#value');
 input.value='测试字号';
 window.editor=createBugRichTextEditor({host,input});
 window.draft=editor.getValue();
 host.addEventListener('input',()=>{window.draft=editor.getValue();});
 const {createGlobalDatePanel}=await import('/global-date-panel.js');
 const panel=createGlobalDatePanel();
 document.querySelector('#date').onclick=()=>panel.open({anchor:document.querySelector('#date'),value:{},onSave:()=>{editor.setValue(window.draft);}});
 document.querySelector('#blank').onclick=()=>editor.setValue(window.draft);
 });
 for(const size of ['16px','24px']){
 await page.evaluate(()=>{const e=document.querySelector('.bug-rich-text-editable');e.focus();const r=document.createRange();r.selectNodeContents(e);getSelection().removeAllRanges();getSelection().addRange(r);document.dispatchEvent(new Event('selectionchange'));});
 await page.locator('[data-rich-text-action="font-size"]').click();
 await page.locator(`[data-bug-rich-text-font-size-value="${size}"]`).click();
 assert.match(await page.evaluate(()=>window.draft),new RegExp('font-size:'+size));
 await page.locator('#date').click();await page.locator('#blank').click();
 assert.equal(await page.locator('.bug-rich-text-editable span').last().evaluate(e=>getComputedStyle(e).fontSize),size);
 }
 console.log('PASS: repeated font changes synchronize drafts and survive blur/remount');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
