import test from 'node:test';
import assert from 'node:assert/strict';
import { configuredReportSections } from '../project-report.js';

test('report uses configured labels/order and complete server counts including custom and historical values', () => {
  const report = {summary:{task_status_distribution:{new:2,todo:1,custom:3,retired:1,unknown:1}}, sections:[
    {key:'task_status',items:[{key:'new',label:'旧名称',count:3},{key:'unused',count:0}]},
    {key:'test_result',items:[{key:'passed',label:'通过',count:2,percent:100}]},
  ]};
  const config = {task_status:{aliases:{todo:'new'},options:[
    {id:'new',label:'待处理',position:2,active:true},
    {id:'custom',label:'等待评审',position:0,active:true},
    {id:'retired',label:'历史状态',position:3,active:false},
    {id:'unused',label:'已停用',position:4,active:false},
    {id:'empty',label:'待发布',position:1,active:true},
  ]}};
  const before = JSON.stringify({report,config});
  const result = configuredReportSections(report,config);
  assert.deepEqual(result[0].items.map(row=>[row.key,row.label,row.count,row.percent]),[
    ['custom','等待评审',3,37.5],['empty','待发布',0,0],['new','待处理',3,37.5],
    ['retired','历史状态',1,12.5],['unknown','unknown',1,12.5],
  ]);
  assert.deepEqual(result[1],report.sections[1]);
  assert.equal(JSON.stringify({report,config}),before);
});

test('zero data stays zero and absent configuration retains server sections', () => {
  const report={summary:{bug_severity_distribution:{}},sections:[{key:'bug_severity',items:[{key:'major',count:9}]}]};
  const result=configuredReportSections(report,{bug_severity:{options:[{id:'major',label:'普通',position:0}]}});
  assert.equal(result[0].items[0].count,0);
  assert.equal(result[0].items[0].percent,0);
  assert.deepEqual(configuredReportSections(report),report.sections);
});
