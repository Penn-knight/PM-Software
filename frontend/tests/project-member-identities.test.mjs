import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {normalizeGlobalAssigneeCandidates} from '../global-assignee-picker.js';
import {projectPermissionRole} from '../permission-policy-state.js';

const source=readFileSync(new URL('../app.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function setup(extra={}) {
  const ctx=vm.createContext({state:{token:'member',user:{id:3,status:'active'},users:[],activeProjectId:1,membersProjectID:1,
    members:[{project_id:1,user_id:2},{project_id:1,user_id:3},{project_id:1,user_id:4}],
    projectMemberUsersActorID:3,projectMemberUsers:[{id:2,status:'active',display_name:'Owner'},{id:3,status:'active'},{id:4,status:'disabled'}]},
    normalizeGlobalAssigneeCandidates,projectPermissionRole,renderMembers(){},renderUsers(){},renderTaskUserPickerOptions(){},renderBugAssigneePickerOptions(){},...extra});
  for(const name of ['projectIdentityUsers','globalAssigneeCandidatesForProject','findUser','loadMembers',
    'taskDetailSelectableUsers','taskDetailFollowerIDs','taskDetailValue','renderTaskDetailFollowerPicker']) {
    const start=source.search(new RegExp('(?:async )?function '+name+'\\('));
    const tail=source.slice(start+1).search(/\n(?:async )?function /);
    vm.runInContext(source.slice(start,tail<0?undefined:start+1+tail),ctx);
  }
  return ctx;
}
test('ordinary member can select active peers and render their identities without enterprise users',()=>{
  const ctx=setup();
  assert.deepEqual(Array.from(ctx.globalAssigneeCandidatesForProject(1),user=>user.id),[2,3]);
  assert.equal(ctx.findUser(2).display_name,'Owner');
  assert.equal(ctx.globalAssigneeCandidatesForProject(2).length,0);
  ctx.state.user={id:5,status:'active'};
  assert.equal(ctx.globalAssigneeCandidatesForProject(1).length,0);
  assert.equal(ctx.findUser(2),undefined);
});
test('assignee and follower badges follow each project without changing the account',()=>{
  const ctx=setup({escapeHTML:String,taskDetailFollowerPickerAvatar:()=>''});
  const {state}=ctx;
  state.user.company_role='member';
  state.members=[{project_id:1,user_id:3,role:'developer'},{project_id:2,user_id:3,role:'observer'}];
  for(const id of [1,2,1]) {
    state.activeProjectId=state.membersProjectID=id;
    assert.equal(ctx.globalAssigneeCandidatesForProject(id)[0].external,id===2);
    const menu=ctx.renderTaskDetailFollowerPicker({created_by:3});
    assert.equal(menu.includes('task-detail-follower-external-badge'),id===2);
    assert.equal(state.user.company_role,'member');
  }
});
test('member response from a previous login cannot replace current identities',async()=>{
  let resolve;
  const ctx=setup({api:()=>new Promise(done=>resolve=done)});
  const pending=ctx.loadMembers({}, {projectID:1,isCurrent:()=>true});
  ctx.state.token='another-account';ctx.state.user={id:5,status:'active'};
  resolve({members:[{user_id:99}],users:[{id:99,status:'active'}]});
  await pending;
  assert.equal(ctx.state.projectMemberUsers.some(user=>user.id===99),false);
  assert.equal(ctx.globalAssigneeCandidatesForProject(1).length,0);
});
test('member response from a previous project is ignored',async()=>{
  let resolve,current=true;
  const ctx=setup({api:()=>new Promise(done=>resolve=done)});
  const pending=ctx.loadMembers({}, {projectID:1,isCurrent:()=>current});
  current=false;ctx.state.activeProjectId=2;
  resolve({members:[{user_id:99}],users:[{id:99,status:'active'}]});
  await pending;
  assert.equal(ctx.globalAssigneeCandidatesForProject(2).length,0);
});
