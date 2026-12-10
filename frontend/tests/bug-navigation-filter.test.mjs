import test from 'node:test';
import assert from 'node:assert/strict';
import { filterBugsByNavigation } from '../bug-navigation-filter.js';
const bugs = [
  {id:1, project_id:3, assignee_id:1, created_by:2, follower_ids:[2]},
  {id:2, project_id:3, assignee_id:2, created_by:1, follower_ids:[1]},
  {id:3, project_id:3, assignee_id:0, created_by:2, follower_ids:[]},
  {id:4, project_id:4, assignee_id:1, created_by:1, follower_ids:[1]},
];
const select = (filter, extra={}) => filterBugsByNavigation(bugs, {filter, userID:1, projectID:3, ...extra}).map(b=>b.id);
test('bug navigation uses actual account and project relationships',()=>{
  assert.deepEqual(select('responsible'),[1]);
  assert.deepEqual(select('following'),[2]);
  assert.deepEqual(select('created'),[2]);
  assert.deepEqual(select('all'),[1,2,3]);
  assert.deepEqual(select('completed'),[1,2,3]); // status is a separate intersecting filter
  for (const filter of ['responsible','following','created','assigned']) assert.deepEqual(select(filter,{userID:0}),[]);
  assert.deepEqual(select('all',{projectID:0}),[]);
});
test('assignment requires a real assignment by this account, including historical reassignment',()=>{
  const log={project_id:3,target_type:'bug',action:'assignee_changed',actor_id:1,old_value:'0',new_value:'2'};
  const activityLogs=[{...log,target_id:1}, {...log,target_id:1,actor_id:2,old_value:'2',new_value:'1'},
    {...log,target_id:2,target_type:'task'}, {...log,target_id:2,action:'created'},
    {...log,target_id:2,project_id:4}, {...log,target_id:2,new_value:'0'}, {...log,target_id:2,old_value:'2'},
    {...log,target_id:3,actor_id:2}];
  assert.deepEqual(select('assigned',{activityLogs}),[1]);
  assert.deepEqual(select('assigned'),[]);
});
