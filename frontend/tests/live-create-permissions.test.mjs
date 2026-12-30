import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');

function createForm() {
  const footer = {
    querySelector() { return this.message; },
    prepend(message) { this.message = message; message.remove = () => { this.message = null; }; },
  };
  return {
    footer, elements:{project_id:{value:'3'}, title:{value:'草稿'}},
    querySelector:()=>null, closest:()=>({querySelector:()=>footer}),
    getAttribute() { return String(Boolean(this.busy)); },
  };
}

function setup() {
  const elements = {taskForm:createForm(), bugForm:createForm()};
  const buttons = Array.from({length:3},()=>({disabled:false,dataset:{}}));
  const grants = {'task:create':true,'bug:create':true};
  const writes = [];
  const editor = {setDisabled(value){this.disabled=value;}};
  const ctx = vm.createContext({
    state:{activeProjectId:3}, elements, bugRichTextEditors:new Map([['create:description',editor]]),
    document:{
      createElement:()=>({dataset:{},setAttribute(){}}),
      querySelectorAll:selector=>selector.includes('taskForm') ? [buttons[0]] : buttons.slice(1),
    },
    canProjectAction:code=>grants[code],closeGlobalAssigneePickerForForm(){},
    taskGlobalDatePanelScope:'quick-create',taskGlobalDatePanel:{close(){this.closed=true;}},
    api:path=>writes.push(path),uploadForm:path=>writes.push(path),
    writeLog(){},setBugFormError(){},selectedBugCreationList:()=>({id:1,project_id:3}),
  });
  for (const name of ['syncCreationFormPermissions','syncSubmitButtons','createProjectRequestContext',
    'bugSubmissionDependencies','submitBugCreate']) {
    const start=app.indexOf('function '+name+'(');
    assert.notEqual(start,-1);
    vm.runInContext(app.slice(start,app.indexOf('\n}',start)+2),ctx);
  }
  return {ctx,grants,buttons,editor,elements,writes};
}

test('open create forms retain drafts, respect submit locks and become editable again without a reload',()=>{
  const {ctx,grants,buttons,editor,elements} = setup();
  buttons[2].disabled=true;
  grants['task:create']=grants['bug:create']=false;
  ctx.syncCreationFormPermissions();
  assert.ok(ctx.taskGlobalDatePanel.closed);
  assert.ok(editor.disabled);
  assert.ok(buttons.every(b=>b.disabled));
  for(const form of Object.values(elements)) {
    assert.equal(form.inert,true);
    assert.match(form.footer.message.textContent,/草稿已保留/);
  }
  grants['task:create']=grants['bug:create']=true;
  elements.bugForm.busy=true;
  ctx.syncCreationFormPermissions();
  assert.ok(editor.disabled,'an in-flight request still owns the rich editor');
  elements.bugForm.busy=false;
  ctx.syncCreationFormPermissions();
  assert.equal(editor.disabled,false);
  assert.deepEqual(buttons.map(b=>b.disabled),[false,false,true]);
  for(const form of Object.values(elements)) {
    assert.equal(form.inert,false);
    assert.equal(form.footer.message,null);
    assert.equal(form.elements.title.value,'草稿');
  }
});

test('revocation blocks both defect submit intents and further attachments even after a prior write',()=>{
  const {ctx,grants,writes}=setup();
  const request=ctx.bugSubmissionDependencies('create');
  request.submitBody({projectID:3});
  grants['bug:create']=false;
  assert.equal(ctx.submitBugCreate('close'),false);
  assert.equal(ctx.submitBugCreate('continue'),false);
  assert.throws(()=>request.submitBody({projectID:3}),/权限/);
  assert.throws(()=>request.updateBody(11,{}),/权限/);
  assert.throws(()=>request.upload('file'),/权限/);
  assert.deepEqual(writes,['/api/v1/projects/3/bugs']);
  grants['bug:create']=true;
  request.upload('file');
  ctx.state.activeProjectId=8;
  assert.throws(()=>request.upload('stale'),/权限/);
  assert.deepEqual(writes,['/api/v1/projects/3/bugs','file']);
});

test('task form submission without a submitter is blocked when creation permission is lost',async()=>{
  const {ctx,grants,elements,writes}=setup();
  ctx.on=(form,event,listener)=>{ctx.submit=listener;};
  ctx.FormData=class {get(key){return elements.taskForm.elements[key]?.value;}};
  elements.taskForm.checkValidity=()=>true;
  vm.runInContext(app.slice(app.indexOf('on(elements.taskForm, "submit"'), app.indexOf('on(elements.taskStatusForm, "submit"')),ctx);
  grants['task:create']=false;
  await ctx.submit({preventDefault(){}, currentTarget:elements.taskForm});
  assert.deepEqual(writes,[]);
});
