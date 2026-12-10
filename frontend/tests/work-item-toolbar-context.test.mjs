import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {filterByGroupCompletion} from '../work-item-navigation-counts.js';
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
function source(name){const start=app.indexOf(`function ${name}(`);assert(start>=0);return app.slice(start,app.indexOf('\n}',start)+2);}
test('completion follows project and list group identity after rename, with legacy fallback',()=>{
 const state={taskStatusScope:'completed',taskGroups:[{id:1,project_id:2,task_list_id:3,name:'已完成'}],bugGroups:[{id:1,project_id:2,bug_list_id:3,name:'已完成'}]};
 const f=new Function('state','filterByGroupCompletion',`${source('filterTasksByStatusScope')}${source('filterBugsByStatusScope')}return {filterTasksByStatusScope,filterBugsByStatusScope}`)(state,filterByGroupCompletion);
 const task={id:1,project_id:2,task_list_id:3,task_group_id:1,status:'new'};
 const bug={id:1,project_id:2,bug_list_id:3,bug_group_id:1,status:'new'};
 assert.equal(f.filterTasksByStatusScope([task]).length,1);assert.equal(f.filterBugsByStatusScope([bug],'completed').length,1);
 state.taskGroups[0].name=state.bugGroups[0].name='进行中';
 assert.equal(f.filterTasksByStatusScope([{...task,status:'done'}]).length,0);assert.equal(f.filterBugsByStatusScope([{...bug,status:'verified'}],'completed').length,0);
 assert.equal(f.filterBugsByStatusScope([{...bug,project_id:9,status:'verified'}],'completed').length,1);
});
test('project transition clears conditions and legacy queries, closes toolbar overlays and resets captions',()=>{
 const state={taskFilterConditions:[{value:'old'}],bugFilterConditions:[{value:'old'}],filters:{tasks:{priority:'old'},bugs:{status:'old'},testCases:{id:1}},taskCenterTaskListID:1,bugCenterListID:2,taskCenterFilter:'responsible',bugCenterFilter:'list'};
 const names=['closeTaskFilterPanel','closeBugFilterPanel','closeTaskStatusMenu','closeBugStatusMenu','closeTaskSortMenu','closeBugSortMenu','closeTaskGroupMenu','closeBugGroupMenu','renderTaskStatusMenu','renderBugStatusMenu','renderTaskSortMenu','renderBugSortMenu','renderTaskGroupMenu','renderBugGroupMenu'];
 const calls=[];new Function('state',...names,`${source('taskStatusScopeForCenterFilter')}${source('bugStatusScopeForCenterFilter')}${source('resetWorkItemToolbarContext')}resetWorkItemToolbarContext();`)(state,...names.map(name=>()=>calls.push(name)));
 assert.deepEqual(state.taskFilterConditions,[]);assert.deepEqual(state.bugFilterConditions,[]);assert.deepEqual(state.filters,{tasks:{},bugs:{},testCases:{id:1}});
 assert.equal(state.taskStatusScope,'all');assert.equal(state.bugStatusScope,'all');assert.equal(state.taskGroupMode,'none');assert.equal(state.bugSortMode,'manual');assert.deepEqual(calls,names);
});
