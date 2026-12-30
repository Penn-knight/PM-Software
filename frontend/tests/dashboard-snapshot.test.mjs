import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {readDashboardSnapshot:read,saveDashboardSnapshot:save,clearDashboardSnapshots:clear,
  readReportSnapshot,saveReportSnapshot,hasReportData,
  readTodoSnapshot,saveTodoSnapshot}=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync(new URL('../dashboard-snapshot.js',import.meta.url))).toString('base64'));
function storage(){const map=new Map();return {get length(){return map.size;},key:i=>[...map.keys()][i],getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};}
test('recent snapshots are scoped to both account and project and exclude credentials',()=>{
 const s=storage();save(s,1,2,{tasks:[{id:9}],token:'secret',user:{id:1}},1000);
 assert.equal(read(s,1,2,1001).tasks[0].id,9);
 assert.equal(read(s,2,2,1001),null);assert.equal(read(s,1,3,1001),null);
 assert.equal(s.getItem(s.key(0)).includes('secret'),false);
 assert.equal(read(s,1,2,301001),null);assert.equal(read(s,1,2,999),null);
});
test('invalid and unavailable storage fall back to fresh API data',()=>{
 const s=storage();save(s,1,2,{tasks:[]},1000);s.setItem(s.key(0),'broken');assert.equal(read(s,1,2,1001),null);
 const unavailable={getItem(){throw Error('disabled')},setItem(){throw Error('quota')}};
 assert.equal(read(unavailable,1,2),null);assert.doesNotThrow(()=>save(unavailable,1,2,{}));
});
test('snapshots from before AI draft isolation cannot repopulate counts, messages or test cases',()=>{
  const s=storage();
  save(s,1,2,{test_cases:[{id:1,created_by:3}],activity_logs:[{target_type:'ai_generation_job'}]});
  saveReportSnapshot(s,1,2,{project_id:2,total_work_items:1});
  saveTodoSnapshot(s,1,2,{test_cases:[{id:1}]});
  for (let i=0; i<s.length; i++) {
    const record=JSON.parse(s.getItem(s.key(i)));
    delete record.caseVisibilityVersion;
    s.setItem(s.key(i),JSON.stringify(record));
  }
  assert.equal(read(s,1,2),null);
  assert.equal(readReportSnapshot(s,1,2),null);
  assert.equal(readTodoSnapshot(s,1,2),null);
});
test('logout and mutations can clear snapshots without removing preferences',()=>{
 const s=storage();s.setItem('preferences','keep');save(s,1,1,{});save(s,1,2,{});saveTodoSnapshot(s,1,1,{tasks:[{id:1}]});
 saveReportSnapshot(s,1,2,{project_id:2,total_work_items:1});clear(s);
 assert.equal(s.length,1);assert.equal(s.getItem('preferences'),'keep');
});

test('report previews keep only the current project aggregates and expire or clear on confirmed empty',()=>{
  const s=storage();
  const report={project_id:2,summary:{tasks_total:3},sections:[{key:'task_status',items:[{key:'new',count:3}]}]};
  saveReportSnapshot(s,1,2,{...report,notifications:[{title:'private'}]},1000);
  assert.deepEqual(readReportSnapshot(s,1,2,1001),report);
  assert.equal(readReportSnapshot(s,2,2,1001),null);
  assert.equal(readReportSnapshot(s,1,3,1001),null);
  assert.equal(readReportSnapshot(s,1,2,301001),null);
  assert.equal(hasReportData({sections:report.sections}),true);
  assert.equal(hasReportData({summary:{work_log_minutes_total:60}}),true);
  saveReportSnapshot(s,1,2,{project_id:2,summary:{tasks_total:0},sections:[]},1002);
  assert.equal(readReportSnapshot(s,1,2,1003),null);
  saveReportSnapshot(s,1,3,report,1004);
  assert.equal(s.length,0);
});

test('personal previews retain verification rows and status groups without leaking project totals or detail data',()=>{
  const s=storage();
  save(s,1,2,{tasks:[{id:5}]},1000);
  const bug={id:8,project_id:2,bug_group_id:10,bug_list_id:11,bug_code:'BUG-8',title:'登录验证',status:'fixed'};
  const group={id:10,project_id:2,bug_list_id:11,name:'已解决'};
  saveTodoSnapshot(s,1,2,{verify_bugs:[{...bug,description:'private'}],bug_groups:[group],notifications:[{title:'private'}]},1000);
  const personal=readTodoSnapshot(s,1,2,1001);
  assert.deepEqual(personal.tasks,[]);
  assert.deepEqual(personal.verify_bugs,[bug]);
  assert.deepEqual(personal.bug_groups,[group]);
  assert.equal(JSON.stringify(personal).includes('private'),false);
  assert.equal(read(s,1,2,1001).tasks[0].id,5);
  assert.equal(readTodoSnapshot(s,2,2,1001),null);
  assert.equal(readTodoSnapshot(s,1,3,1001),null);
  assert.equal(readTodoSnapshot(s,1,2,301001),null);
  saveTodoSnapshot(s,1,2,{tasks:[]},1002);
  assert.equal(readTodoSnapshot(s,1,2,1003),null);
  assert.equal(read(s,1,2,1003).tasks[0].id,5);
});
