import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const fn=name=>{const match=new RegExp(`(?:async )?function ${name}\\(`).exec(source);assert.ok(match,name);return source.slice(match.index,source.indexOf('\nfunction ',match.index+match[0].length));};

test('opening a child directly from the list restores its parent heading',()=>{
 const stack=[];
 const drawer={querySelector:()=>null,classList:{add(){}},hidden:true};
 const child={id:20,parent_task_id:19,project_id:3,title:'子任务'};
 const ctx=vm.createContext({state:{tasks:[{id:19,project_id:3,title:'父任务'},child],taskDetail:{task:child}},taskDetailNavigationStack:stack,taskDetailDrawer:drawer,taskDetailBackdrop:drawer,taskDetailDrawerBody:{},document:{body:{classList:{add(){}}}},invalidateTaskDetailCloseRequest(){},resetTaskDetailNavigation(){stack.length=0;},renderTaskDetailDrawer(){},taskDetailValue:String,escapeAttribute:String,escapeHTML:String});
 // Include the helper when present so this exercises the actual opening path.
 if(source.includes('function seedTaskDetailParentNavigation('))vm.runInContext(fn('seedTaskDetailParentNavigation'),ctx);
 for(const name of ['openTaskDetailDrawer','renderTaskDetailParentBreadcrumb'])vm.runInContext(fn(name),ctx);
 ctx.openTaskDetailDrawer(child,{dataset:{taskId:'20'}});
 assert.equal(stack[0]?.taskID,19);
 const heading=ctx.renderTaskDetailParentBreadcrumb();
 assert.match(heading,/父任务/);
 assert.match(heading,/data-task-detail-parent-back/);
});

for(const stale of [false,true]) test(`parent heading loads complete parent detail when clicked (stale: ${stale})`,async()=>{
 const child={id:20,parent_task_id:19,project_id:3,title:'子任务'};
 const parent={id:19,parent_task_id:0,project_id:3,title:'父任务'};
 const entry={taskID:19,title:'父任务',detail:null,originTaskID:20};
 const ctx=vm.createContext({state:{tasks:[parent,child],taskDetail:{task:child}},taskDetailNavigationStack:[entry],taskDetailCurrentRequest:1,taskDetailDrawer:{classList:{contains:()=>true},querySelector:()=>null},openTaskDetailEditorAfterCommit:async callback=>{callback();return true;},beginTaskDetailRequest:()=>++ctx.taskDetailCurrentRequest,createProjectRequestContext:()=>({isCurrent:()=>true}),api:async()=>{if(stale)ctx.taskDetailCurrentRequest++;return {task:parent,comments:[{id:3}],attachments:[],subtasks:[child]};},mergeTaskCenterTask:(old,next)=>old.id===next.id?{...old,...next}:old,invalidateTaskDetailRequest(){ctx.taskDetailCurrentRequest++;},resetTaskDetailViewDrafts(){},renderTaskDetailDrawer(){},writeLog(){}});
 for(const name of ['seedTaskDetailParentNavigation','returnTaskDetailToParent'])vm.runInContext(fn(name),ctx);
 assert.equal(await ctx.returnTaskDetailToParent(),!stale);
 assert.equal(ctx.state.taskDetail.task.id,stale?20:19);
 if(!stale)assert.equal(ctx.state.taskDetail.comments[0].id,3);
});

test('top-level tasks do not gain a parent heading',()=>{
 const ctx=vm.createContext({state:{tasks:[]},taskDetailNavigationStack:[]});
 vm.runInContext(fn('seedTaskDetailParentNavigation'),ctx);
 assert.equal(ctx.seedTaskDetailParentNavigation({id:19,parent_task_id:0}),null);
 assert.equal(ctx.taskDetailNavigationStack.length,0);
});
