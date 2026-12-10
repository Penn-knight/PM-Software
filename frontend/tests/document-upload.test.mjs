import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const start=source.indexOf('async function uploadDocumentFiles(');
const end=source.indexOf("on(document.getElementById('documentUploadButton')",start);

test('selected files upload to captured folder, report partial failures and refresh once',async()=>{
  const button={disabled:false,textContent:'上传'};
  const input={files:[{name:'ok.txt'},{name:'bad.txt'}],dataset:{projectId:'3',folder:'project/QA'},value:'selected'};
  const calls=[],notices=[];let refreshed=0;
  const ctx=vm.createContext({state:{activeProjectId:3,user:{id:7}},document:{getElementById:()=>button},FormData:class{append(key,file){this.file=file;}},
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
