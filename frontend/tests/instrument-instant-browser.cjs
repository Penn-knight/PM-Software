const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('http://instrument.test/**', route => {
      const file = new URL(route.request().url()).pathname;
      return route.fulfill(file === '/' ? {
        contentType:'text/html', body:'<!doctype html><section><main></main></section>',
      } : {path:path.join(__dirname,'..',file)});
    });
    await page.goto('http://instrument.test/');
    const result = await page.evaluate(async () => {
      const {mountProjectDashboard} = await import('/project-dashboard.js');
      const root = document.querySelector('main');
      const empty = {tasks:[],bugs:[],test_cases:[],task_groups:[],bug_groups:[],activity_logs:[]};
      const oneTask = {...empty, tasks:[{id:1,project_id:1,title:'测试任务',status:'new',assignee_id:1}]};
      let incoming = oneTask, gate = Promise.withResolvers(), history;
      const api = async url => {
        const field = new URL(url,location.href).pathname.split('/').pop().replaceAll('-','_');
        await gate.promise;
        if (history && field === 'activity_logs') await history.promise;
        return {[field]:incoming[field]};
      };
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const until = async check => {
        for (let i=0;i<100;i++) {
          if (check()) return;
          await frame();
        }
        throw new Error(root.innerText);
      };
      const finish = async () => {
        gate.resolve();
        await until(() => !root.hasAttribute('aria-busy'));
      };
      const mount = cached => mountProjectDashboard(root,{
        projectID:1, api, initialLayout:null, initialData:cached, recentLists:cached,
        layoutRequest:async () => ({version:0,cards:null}),
      });
      const snapshot = () => ({
        count:root.querySelector('[data-card-type="open-tasks"] strong')?.textContent,
        empty:root.textContent.includes('暂无'),
      });
      let dispose = mount(empty);
      const startup = snapshot();
      await finish();
      const loaded = snapshot();
      dispose();
      gate = Promise.withResolvers();
      dispose = mount(oneTask);
      const partialCache = snapshot();
      await finish();
      gate = Promise.withResolvers();
      history = Promise.withResolvers();
      incoming = {...oneTask,activity_logs:[{id:7,target_type:'bug',action:'created'}]};
      dispose.refresh(true);
      const revisit = snapshot();
      gate.resolve();
      await until(() => root.querySelector('[data-instrument-history-pending]'));
      const waitingForHistory = root.textContent.includes('暂无缺陷历史数据');
      history.resolve();
      await finish();
      const historyShown = Boolean(root.querySelector('.instrument-trend'));
      gate = Promise.withResolvers();
      incoming = empty;
      dispose.refresh(true);
      await finish();
      const confirmedEmpty = snapshot();
      gate = Promise.withResolvers();
      incoming = oneTask;
      dispose.refresh(true);
      const returningToEmpty = snapshot();
      await finish();
      const latest = snapshot();
      dispose();
      return {startup,loaded,partialCache,revisit,waitingForHistory,historyShown,confirmedEmpty,returningToEmpty,latest};
    });
    for (const key of ['startup','returningToEmpty']) assert.deepEqual(result[key],{count:'—',empty:false}, key);
    for (const key of ['partialCache','revisit']) assert.deepEqual(result[key],{count:'1',empty:false}, key);
    for (const key of ['loaded','latest']) assert.deepEqual(result[key],{count:'1',empty:true}, key);
    assert.equal(result.waitingForHistory,false);
    assert.equal(result.historyShown,true);
    assert.deepEqual(result.confirmedEmpty,{count:'0',empty:true});
    assert.deepEqual(errors,[]);
    console.log('PASS instrument empty snapshots, instant existing rows, delayed history and confirmed empty state');
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode = 1;});
