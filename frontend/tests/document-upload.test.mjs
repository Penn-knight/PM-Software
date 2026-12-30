import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createFeishuImportBatch, savedAsFeishuShortcut} from '../document-shortcut.js';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const start=source.indexOf('async function uploadDocumentFiles(');
const end=source.indexOf("on(document.getElementById('documentUploadButton')",start);

test('selected files upload to captured folder, report partial failures and refresh once',async()=>{
  const button={disabled:false,textContent:'上传'};
  const input={files:[{name:'ok.txt'},{name:'bad.txt'}],dataset:{projectId:'3',userId:'7',folder:'project/QA'},value:'selected'};
  const calls=[],notices=[];let refreshed=0;
  const ctx=vm.createContext({createFeishuImportBatch,state:{activeProjectId:3,user:{id:7}},document:{getElementById:()=>button},FormData:class{append(key,file){this.file=file;}},
    createProjectRequestContext:id=>({isCurrent:()=>ctx.state.activeProjectId===id}),documentOpenSequence:0,
    uploadForm:async(url,body)=>{calls.push(url);if(body.file.name==='bad.txt')throw new Error('失败');},
    refreshDocumentAttachments:async()=>{refreshed++;},showAppToast:(...args)=>notices.push(args)});
  vm.runInContext(source.slice(start,end),ctx);
  await ctx.uploadDocumentFiles(input);
  assert.deepEqual(calls,Array(2).fill('/api/v1/projects/3/documents?folder=project%2FQA'));
  assert.equal(refreshed,1);assert.equal(button.disabled,false);assert.equal(input.value,'');
  assert.ok(notices.some(([text])=>text.includes('已上传 1 个文件')));
  assert.ok(notices.some(([text])=>text.includes('bad.txt')));
  ctx.state.activeProjectId=4;
  await ctx.uploadDocumentFiles(input);
  assert.equal(calls.length,2,'project switch must reject the old picker snapshot');
});

test('single imports open the editable local attachment only while the same user and view remain active',async()=>{
  const state={activeProjectId:3,activeView:'documents',user:{id:7}};
  const button={disabled:false,textContent:'上传'};
  const input={files:[{name:'清单.URL'}],dataset:{projectId:'3',userId:'7',folder:'project'},value:'selected'};
  const file={id:9,file_name:'清单.xlsx',project_id:3};
  const listed={...file,access:{can_edit:true}};
  const opens=[],notices=[];let refreshed=0,uploads=0;
  const ctx=vm.createContext({createFeishuImportBatch,state,document:{getElementById:()=>button},FormData:class{append(){}},
    createProjectRequestContext:id=>({isCurrent:()=>state.activeProjectId===id}),documentOpenSequence:0,
    currentDocumentUploadFolder:()=>input.dataset.folder,showAppToast:(...args)=>notices.push(args),
    openProjectDocument:async item=>opens.push(item),
    uploadForm:async()=>{uploads++;assert.match(button.textContent,/导入中/);return {imported_from:'feishu',attachment:file};},
    refreshDocumentAttachments:async()=>{refreshed++;state.documentAttachments={items:[listed]};}});
  vm.runInContext(source.slice(start,end),ctx);
  await ctx.uploadDocumentFiles(input);
  assert.deepEqual(opens,[listed]);
  assert.equal(notices.at(-1)[0],'已导入 1 个飞书文件');
  input.files.push({name:'另一个.url'});
  await ctx.uploadDocumentFiles(input);
  assert.equal(uploads,3);assert.equal(refreshed,2);assert.equal(opens.length,1);
  input.files.pop();
  ctx.refreshDocumentAttachments=async()=>{state.user={id:8};};
  await ctx.uploadDocumentFiles(input);
  assert.equal(opens.length,1);
  await ctx.uploadDocumentFiles(input);
  assert.equal(uploads,4,'picker from another account must not submit');
});

test('one missing scope is reported once for ten shortcuts, while real files and unrelated links upload', async () => {
  const shortcut = (name, url) => new File(['[InternetShortcut]\r\nURL=' + url], name);
  const links = Array.from({length:10}, (_, i) => shortcut(`文件${i}.url`, 'https://team.feishu.cn/docx/Doc' + i));
  const files = [...links, new File([], '原件.docx'), new File([], '清单.xlsx'), shortcut('网址.url', 'https://example.org/')];
  const state = {activeProjectId:3, activeView:'documents', user:{id:7}};
  const input = {files, dataset:{projectId:'3', userId:'7', folder:'project/QA'}};
  const button = {disabled:false};
  const calls = [], reports = [], opened = [], pickers = [], notices = [];
  let refreshed = 0;
  const ctx = vm.createContext({
    createFeishuImportBatch, savedAsFeishuShortcut, state, FormData, documentOpenSequence:0,
    document:{getElementById:()=>button, querySelector:()=>null},
    createProjectRequestContext:id=>({isCurrent:()=>state.activeProjectId === id}),
    currentDocumentUploadFolder:()=>input.dataset.folder, showAppToast:message=>notices.push(message),
    showFeishuImportReport:report=>reports.push(report), selectDocumentUploads:flag=>pickers.push(flag),
    refreshDocumentAttachments:async()=>{refreshed++;}, openProjectDocument:async item=>opened.push(item.file_name),
    uploadForm:async (url, body)=>{
      const file = body.get('file');
      calls.push(file.name);
      if (links.some(link => link.name === file.name)) {
        throw Object.assign(new Error('应用缺少云文档导出权限'), {data:{code:'feishu_export_scope'}});
      }
      return {attachment:{id:calls.length, file_name:file.name}};
    },
  });
  vm.runInContext(source.slice(start,end),ctx);
  await ctx.uploadDocumentFiles(input);
  assert.deepEqual(calls, ['文件0.url','原件.docx','清单.xlsx','网址.url']);
  assert.equal(refreshed, 1);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].summary, '已上传 3 个文件');
  assert.equal(reports[0].groups.length, 1);
  assert.equal(reports[0].groups[0].skipped, 9);
  assert.deepEqual(reports[0].groups[0].names, links.map(x=>x.name));
  assert.deepEqual(opened, []);
  ctx.uploadForm = async (url, body) => {
    const name = body.get('file').name;
    calls.push(name);
    const attachment = {id:calls.length, file_name:name.replace(/\.url$/, '.docx')};
    return name.endsWith('.url') ? {imported_from:'feishu',attachment} : {attachment};
  };
  input.files = [];
  await reports[0].retry();
  assert.deepEqual(calls.slice(4), links.map(x=>x.name), 'only failed and skipped files should retry');
  assert.equal(notices.at(-1), '已导入 10 个飞书文件');
  reports[0].chooseOffice();
  assert.deepEqual(pickers, [true]);
  input.files = [new File([], '文件0.docx')];
  input.dataset.officeOnly = 'true';
  await ctx.uploadDocumentFiles(input);
  assert.deepEqual(opened, ['文件0.docx']);
  state.user = {id:8};
  reports[0].chooseOffice();
  await reports[0].retry();
  assert.equal(calls.length, 15);
  assert.deepEqual(pickers, [true]);
  assert.match(notices.at(-1), /账号或目录已切换/);
});
