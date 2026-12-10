import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createDocumentPreview } from '../attachment-document-preview.js';

const require = createRequire(import.meta.url);
globalThis.XLSX = require('../vendor/xlsx.full.min.js');
class Element {
  constructor(tag) { this.tagName=tag; this.children=[]; this.attributes={}; this.style={}; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children=children; }
  setAttribute(name,value) { this.attributes[name]=value; }
}
globalThis.document={createElement:tag=>new Element(tag)};

test('PDF previews embed the authenticated blob URL',async()=>{
  const preview=await createDocumentPreview({url:'blob:local-pdf'},'report.pdf');
  assert.equal(preview.children[0].tagName,'iframe');
  assert.equal(preview.children[0].src,'blob:local-pdf');
});
test('spreadsheet preview reads workbook cells and switches sheets',async()=>{
  const workbook=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['名称','数量'],['测试',3]]),'数据');
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['第二页']]),'附表');
  const blob=new Blob([XLSX.write(workbook,{type:'array',bookType:'xlsx'})]);
  const preview=await createDocumentPreview({blob},'table.xlsx');
  const [tabs,content]=preview.children;
  const rows = () => content.children[0].children.filter(child => child.tagName === 'tr');
  assert.deepEqual(rows().map(row => row.children.map(cell => cell.textContent)), [['名称','数量'],['测试','3']]);
  assert.equal(content.children[0].children[0].tagName,'colgroup');
  assert.equal(content.children[0].children[0].children.length,2);
  assert.equal(content.children[0].style.width,'160px');
  assert.equal(rows()[0].style.height,'24px');
  assert.deepEqual(tabs.children.map(tab => tab.attributes['aria-pressed']),['true','false']);
  tabs.children[1].onclick();
  assert.deepEqual(rows().map(row => row.children.map(cell => cell.textContent)),[['第二页']]);
  assert.deepEqual(tabs.children.map(tab => tab.attributes['aria-pressed']),['false','true']);
});
test('XMind ZIP content renders attached and detached topics as collapsible nodes',async()=>{
  const archive=XLSX.CFB.utils.cfb_new();
  XLSX.CFB.utils.cfb_add(archive,'content.json',Buffer.from(JSON.stringify([{rootTopic:{title:'项目',children:{attached:[{title:'文档'}],detached:[{title:'表格'}]}}}])));
  const blob=new Blob([XLSX.CFB.write(archive,{type:'buffer',fileType:'zip'})]);
  const preview=await createDocumentPreview({blob},'map.xmind');
  const details=preview.children[1].children[0].children[0].children[0];
  assert.equal(details.tagName,'details');
  assert.equal(details.children[0].textContent,'项目');
  assert.equal(details.children[1].children.length,2);
});
test('text preview renders markup as plain text',async()=>{
  const preview=await createDocumentPreview({blob:new Blob(['<script>alert(1)</script>'])},'note.txt');
  assert.equal(preview.children[0].tagName,'pre');
  assert.equal(preview.children[0].textContent,'<script>alert(1)</script>');
});
