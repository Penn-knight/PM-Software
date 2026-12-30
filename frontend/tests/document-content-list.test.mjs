import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const renderer = ['visibleDocumentFolders','documentFolderParent','documentFolderListEntries','documentFileLabel','documentFileIcon','renderDocumentFolderContents'].map(name => {
  const start=source.indexOf(`function ${name}(`);
  const rest=source.slice(start);
  const end=rest.slice(10).search(/\n(?:function |on\()/);
  return rest.slice(0,end+10);
}).join('\n');

function setup() {
  const workspace = { dataset: {} };
  const list = { innerHTML: '' };
  const folders = [
    { name: '旧文件夹' },
    { name: '<新文件夹>', creator_name: '创建人', updated_at: '2026-09-14T09:00:00Z', modifier_name: '修改人' },
  ];
  const ctx = vm.createContext({
    state: { user: { id: 7 }, activeProjectId: 3, documentAttachments: {projectID:3,userID:7,items:[],folders:folders.map(folder=>({...folder,path:'project/'+folder.name,access:{can_manage:true,can_delete:true}}))} },
    currentDocumentUploadFolder: () => 'project',
    document: {
      querySelector: selector => selector === '.documents-workbench-shell' ? workspace : { dataset: { documentFolder: 'project' }, closest: () => null },
      getElementById: () => list,
    },
    escapeHTML: value => String(value).replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    escapeAttribute: value => String(value).replaceAll('"', '&quot;'),
    taskUserDisplayName: () => '成员',
  });
  vm.runInContext(renderer, ctx);
  return { ctx, workspace, list };
}

test('legacy folder drafts are removed only after a matching owned folder is confirmed', async () => {
  const key = 'document-folder-drafts:7:3:project';
  const drafts = [
    {name:'另一个人的同名目录', created_by:7, description:'仍待导入'},
    {name:'已导入', created_by:7},
    {name:'待创建', created_by:7},
    {name:'其他账号', created_by:9},
  ];
  const storage = new Map([[key, JSON.stringify(drafts)]]);
  const attempts = [];
  const ctx = vm.createContext({
    state:{user:{id:7},activeProjectId:3},
    localStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)},
    async api(_,request) {
      attempts.push(request.body.path);
      if (request.body.path === 'project/另一个人的同名目录') throw Error('duplicate');
    },
  });
  vm.runInContext(source.slice(source.indexOf('const documentDraftMigrations'),source.indexOf('async function refreshDocumentAttachments')),ctx);
  const visible = [
    {path:'project/另一个人的同名目录',created_by:9},
    {path:'project/已导入',created_by:7},
  ];
  assert.equal(await ctx.importOwnedDocumentDrafts(3,7,visible),true);
  assert.deepEqual(attempts,['project/另一个人的同名目录','project/待创建']);
  assert.deepEqual(JSON.parse(storage.get(key)),[drafts[0],drafts[3]]);
});

test('document root renders actual folders with reference columns, escaped names and newest first', () => {
  const { ctx, list } = setup();
  ctx.renderDocumentFolderContents();
  assert.match(list.innerHTML, />名称<\/th>/);
  assert.match(list.innerHTML, />创建人<\/th>/);
  assert.match(list.innerHTML, />操作<\/th>/);
  assert.match(list.innerHTML, /最近修改时间/);
  assert.match(list.innerHTML, /<td title="2026-09-14">2026-09-14<\/td>/);
  assert.doesNotMatch(list.innerHTML, /修改人/);
  assert.match(list.innerHTML, /&lt;新文件夹&gt;/);
  assert.ok(list.innerHTML.indexOf('data-document-open-folder="project/<新文件夹>"') < list.innerHTML.indexOf('data-document-open-folder="project/旧文件夹"'));
  assert.equal((list.innerHTML.match(/data-document-row /g) || []).length, 2);
  assert.doesNotMatch(list.innerHTML, /type="checkbox"/);
  assert.match(list.innerHTML, />—<\/td>/);
});

test('sort direction preserves fixed columns without inventing child records', () => {
  const { ctx, workspace, list } = setup();
  workspace.dataset.documentDirection = 'asc';
  ctx.renderDocumentFolderContents();
  assert.ok(list.innerHTML.indexOf('data-document-open-folder="project/旧文件夹"') < list.innerHTML.indexOf('data-document-open-folder="project/<新文件夹>"'));
  assert.match(list.innerHTML, />创建人<\/th>/);
  assert.equal(ctx.documentFolderListEntries('project', 'project/旧文件夹').length, 0);
});

test('type filter shows folders, hides them for documents, and restores all files', () => {
  const { ctx, workspace, list } = setup();
  for (const type of ['folder', 'document', 'all']) {
    workspace.dataset.documentType = type;
    ctx.renderDocumentFolderContents();
    assert.equal((list.innerHTML.match(/data-document-row /g) || []).length, type === 'document' ? 0 : 2);
    if (type === 'document') {
      assert.match(list.innerHTML, /暂无文档/);
      assert.doesNotMatch(list.innerHTML, /type="checkbox"/);
    }
  }
});

test('folders stay above files for every sort direction and field', () => {
  const { ctx, workspace, list } = setup();
  ctx.state.documentAttachments = { ...ctx.state.documentAttachments, projectID: 3, userID: 7, items: [
    { id: 50, file_name: 'A.pdf', document_path: 'project', created_at: '2026-09-15T10:00:00Z' },
    { id: 51, file_name: 'Z.pdf', document_path: 'project', created_at: '2026-09-13T10:00:00Z' },
  ] };
  for (const sort of ['name', 'created', 'updated']) {
    for (const direction of ['asc', 'desc']) {
      workspace.dataset.documentSort = sort;
      workspace.dataset.documentDirection = direction;
      ctx.renderDocumentFolderContents();
      const rows = [...list.innerHTML.matchAll(/data-document-id="(\d+)"/g)].map(match => Number(match[1]));
      assert.deepEqual(rows.slice(0, 2), [0, 0]);
      const firstFile = (sort === 'name') === (direction === 'asc') ? 50 : 51;
      assert.deepEqual(rows.slice(2), [firstFile, firstFile === 50 ? 51 : 50]);
    }
  }
});

test('server documents are isolated by project and folder and render download actions', () => {
  const { ctx, workspace, list } = setup();
  ctx.state.documentAttachments = { ...ctx.state.documentAttachments, projectID: 3, userID: 7, items: [
    { id: 50, file_name: '需求.pdf', access:{can_edit:true,can_delete:true}, document_path: 'project', uploaded_by: 7, created_at: '2026-09-14T10:00:00Z' },
    { id: 51, file_name: '子目录.txt', document_path: 'project/旧文件夹', uploaded_by: 7 },
  ] };
  workspace.dataset.documentType = 'document';
  ctx.renderDocumentFolderContents();
  assert.match(list.innerHTML, /data-document-download="50"/);
  assert.match(list.innerHTML, /data-document-inline-action="update">更新/);
  assert.match(list.innerHTML, /data-document-inline-action="delete">删除/);
  assert.doesNotMatch(list.innerHTML, /子目录.txt/);
  assert.equal(ctx.documentFolderListEntries('project', 'project/旧文件夹')[0].id, 51);
  ctx.state.documentAttachments.projectID = 4;
  ctx.renderDocumentFolderContents();
  assert.doesNotMatch(list.innerHTML, /需求.pdf/);
});

test('personal pins, favorites and shortcuts point at the original documents', () => {
  const {ctx,workspace,list}=setup();
  ctx.state.documentAttachments={...ctx.state.documentAttachments,projectID:3,userID:7,items:[
    {id:41,file_name:'Pinned.xlsx',document_path:'project'},
    {id:42,file_name:'Shared.docx',document_path:'shared'},
  ],marks:[{document_id:41,kind:'pin'},{document_id:42,kind:'shortcut',folder:'project'},{document_id:42,kind:'favorite'}]};
  ctx.renderDocumentFolderContents();
  assert.ok(list.innerHTML.indexOf('Pinned.xlsx')<list.innerHTML.indexOf('旧文件夹'));
  assert.match(list.innerHTML,/已置顶/);
  assert.match(list.innerHTML,/data-document-download="42"/);
  assert.match(list.innerHTML,/data-document-inline-action="remove-shortcut">移除快捷方式/);
  workspace.dataset.documentType='favorite';
  ctx.renderDocumentFolderContents();
  assert.match(list.innerHTML,/Shared.docx/);
  assert.match(list.innerHTML,/已收藏/);
  assert.doesNotMatch(list.innerHTML,/移除快捷方式|Pinned.xlsx|旧文件夹/);
});

test('shared files, folders and row actions respect each server grant', () => {
  const {ctx,list} = setup();
  ctx.currentDocumentUploadFolder=()=> 'shared';
  ctx.state.documentAttachments.folders=[{path:'shared/@321/子目录',access:{can_read:true}}];
  ctx.state.documentAttachments.items=[
    {id:81,file_name:'单独分享.pdf',document_path:'shared',access:{can_read:true,can_delete:true}},
    {id:82,file_name:'目录内.pdf',document_path:'shared/@321/子目录',access:{can_read:true}},
  ];
  ctx.renderDocumentFolderContents();
  assert.match(list.innerHTML,/单独分享.pdf/);
  assert.match(list.innerHTML,/data-document-inline-action="delete"/);
  assert.doesNotMatch(list.innerHTML,/data-document-inline-action="update"|目录内.pdf/);
  ctx.currentDocumentUploadFolder=()=> 'shared/@321/子目录';
  ctx.renderDocumentFolderContents();
  assert.match(list.innerHTML,/目录内.pdf/);
  assert.doesNotMatch(list.innerHTML,/data-document-inline-action="(?:delete|update)"|单独分享.pdf/);
  ctx.state.documentAttachments.items=[];
  ctx.renderDocumentFolderContents();
  assert.doesNotMatch(list.innerHTML,/目录内.pdf/);
});
