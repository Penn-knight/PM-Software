import test from 'node:test';
import assert from 'node:assert/strict';
import { filterTasksByNavigation } from '../task-navigation-filter.js';
const tasks = [
  {id:1,project_id:3,assignee_id:1,created_by:2,follower_ids:[2]},
  {id:2,project_id:3,assignee_id:2,created_by:1,follower_ids:[1]},
  {id:3,project_id:3,assignee_id:0,created_by:1,follower_ids:[]},
  {id:4,project_id:3,assignee_ids:['1','2'],created_by:2,follower_ids:['1']},
  {id:5,project_id:4,assignee_id:1,created_by:1,follower_ids:[1]},
];
const select = (filter, extra={}) => filterTasksByNavigation(tasks,{filter,userID:1,projectID:3,...extra}).map(t=>t.id);
test('personal navigation uses actual account relationships and selected project',()=>{
  assert.deepEqual(select('responsible'),[1,4]);
  assert.deepEqual(select('following'),[2,4]);
  assert.deepEqual(select('created'),[2,3]);
  assert.deepEqual(select('all'),[1,2,3,4]);
  assert.deepEqual(select('responsible',{userID:0}),[]);
  assert.deepEqual(select('responsible',{userID:2}),[2,4]);
});
test('assigned includes actual assignment history after reassignment, never inferred from creation',()=>{
  const log=(id,target_id,actor_id,old_value,new_value,project_id=3)=>({id,target_id,actor_id,old_value,new_value,project_id,target_type:'task',action:'assignee_changed'});
  assert.deepEqual(select('assigned'),[]);
  assert.deepEqual(select('assigned',{activityLogs:[log(1,2,1,'0','2')]}),[2]);
  assert.deepEqual(select('assigned',{activityLogs:[log(3,2,2,'3','2'),log(1,2,1,'0','2')]}),[2]);
  assert.deepEqual(select('assigned',{activityLogs:[log(1,1,1,'0','2')]}),[1], 'changed current assignee does not erase assignment history');
  assert.deepEqual(select('assigned',{activityLogs:[log(1,2,1,'0','2'),log(2,2,2,'2','2')]}),[2]);
  assert.deepEqual(select('assigned',{activityLogs:[log(1,2,1,'0','2',4),log(2,3,1,'2','0')]}),[]);
});

test('all tasks includes every authorized project record, including unlisted unrelated tasks',()=>{
 const items=[...tasks,
  {id:6,project_id:3,assignee_id:0,created_by:2,task_list_id:12},
  {id:7,project_id:3,assignee_id:2,created_by:2},
  {id:8,project_id:3,assignee_id:1,created_by:2,status:'done'},
  {id:9,project_id:3,assignee_id:2,created_by:2,updated_by:1},
 ];
 const activityLogs=[{project_id:3,target_type:'task',target_id:7,action:'assignee_changed',actor_id:1,old_value:'0',new_value:'2'}];
 const choose=extra=>filterTasksByNavigation(items,{filter:'all',userID:1,projectID:3,activityLogs,...extra}).map(t=>t.id);
 assert.deepEqual(choose(),[1,2,3,4,6,7,8,9]);
 assert.deepEqual(choose({userID:0}),[]);
 assert.deepEqual(choose({projectID:4}),[5]);
 assert.deepEqual(choose({taskLists:[{id:12,project_id:3}]}),[1,2,3,4,6,7,8,9]);
 assert.deepEqual(choose({taskLists:[{id:12,project_id:4}]}),[1,2,3,4,6,7,8,9]);
 assert.deepEqual(choose({filter:'project'}),[1,2,3,4,6,7,8,9], 'explicit task-list scope remains separate');
});
