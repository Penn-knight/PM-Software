const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

const users = ['alice', 'bob'].map((username, index) => ({
  username, id: index + 1, display_name: username, status: 'active', company_role: 'admin',
}));
const project = {id: 1, name: '多人协作', owner_id: 1};
const jobs = [], cases = [], errors = [], submissions = [];
const gate = () => Promise.withResolvers();
const pending = [gate(), gate(), gate(), gate()];
const caseURL = '**/projects/1/ai/test-cases/generate';
const generator = '.rail-item[data-view="ai"]';
const review = '.rail-item[data-tab-shortcut="testcase-review"]';
const form = '#aiGenerateForm';

async function createPage(browser, initialUser) {
  const page = await browser.newPage({viewport: {width: 1680,height: 1024}});
  page.setDefaultTimeout(7000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(user => {
    localStorage.setItem('token', 'fixture-' + user.id);
    localStorage.setItem('user', JSON.stringify(user));
    localStorage.setItem('activeProjectId', '1');
    localStorage.setItem('activeView', 'ai');
    localStorage.setItem('workspace-bootstrap:' + user.id + ':1:v3', JSON.stringify({
      projects: [{id:1,name:'多人协作'}], tasks:[], bugs:[],
      testCases:[{id:9,project_id:1,source:'ai',status:'draft',created_by:3,title:'历史私有草稿'}],
      aiJobs:[{id:9,project_id:1,created_by:3,prompt_input:'历史私有输入'}],
    }));
  }, initialUser);
  let user = initialUser;
  await page.route('http://case.test/**', async route => {
    const req = route.request(), pathname = new URL(req.url()).pathname;
    if (!pathname.startsWith('/api/')) {
      return route.fulfill({path: path.join(__dirname,'..',pathname === '/' ? 'index.html' : pathname)});
    }
    if (pathname.endsWith('/auth/login')) user = users.find(item => item.username === req.postDataJSON().username);
    const actorID = user.id;
    if (pathname.endsWith('/ai/test-cases/generate')) {
      const index = submissions.length;
      submissions.push([actorID, req.postDataJSON().feature_name]);
      const job = {id:index+1,project_id:1,created_by:actorID,prompt_input:'private-input-' + actorID,status:'completed'};
      const item = {id:index+1,project_id:1,created_by:actorID,source:'ai',ai_job_id:job.id,status:'draft',
        import_feature:'同名功能',import_module:'模块',title:'账号' + actorID + '生成的用例' + (index+1),priority:'P1'};
      jobs.push(job);
      cases.push(item);
      await pending[index].promise;
      return route.fulfill({json:{job,test_cases:[item]}});
    }
    if (pathname.endsWith('/test-cases/move')) {
      const {ids,destination} = req.postDataJSON();
      assert.equal(destination, 'pending_review');
      const selected = cases.filter(item => ids.includes(item.id));
      assert.deepEqual(selected.map(item => item.created_by), [actorID]);
      selected.forEach(item => { item.status = destination; });
      return route.fulfill({json:{test_cases:selected}});
    }
    // Mixed responses exercise the browser's own filtering, independently
    // of the server's access checks, e.g. during a rolling upgrade.
    const steps = Object.fromEntries(cases.map(item => [item.id,[{action:'步骤' + item.created_by,expected_result:'成功'}]]));
    return route.fulfill({json:{user,token:'fixture-'+actorID,users,projects:[project],members:users,
      configured:true,ai_name:'DeepSeek',jobs,test_cases:cases,steps_by_test_case:steps,
      tasks:[],bugs:[],modules:[],versions:[],field_configurations:[],notifications:[],activity_logs:[],permissions:[]}});
  });
  await page.goto('http://case.test/');
  await page.waitForLoadState('networkidle');
  assert.doesNotMatch(await page.locator('#aiJobRows').innerText(), /历史私有/);
  return page;
}

async function submit(page) {
  await page.locator(form + ' [name=feature_name]').fill('同名功能');
  await Promise.all([page.waitForRequest(caseURL),page.locator('#aiGenerateSubmit').click()]);
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome',headless:true});
  try {
    const [alice,bob] = await Promise.all(users.map(user => createPage(browser,user)));
    await submit(alice);
    await submit(bob);
    assert.deepEqual(submissions,[[1,'同名功能'],[2,'同名功能']]);
    pending[1].resolve();
    pending[0].resolve();
    for (const [index,page] of [alice,bob].entries()) {
      await page.locator('#aiJobRows [data-ai-case-select]').waitFor();
      assert.deepEqual(await page.locator('#aiJobRows [data-ai-case-select]').evaluateAll(rows =>
        rows.map(row => Number(row.dataset.aiCaseSelect))),[index+1]);
      assert.match(await page.locator('#aiJobRows').innerText(), new RegExp('步骤'+(index+1)));
      await page.waitForLoadState('networkidle');
      assert.doesNotMatch(await page.evaluate(() => localStorage.getItem('workspace-bootstrap:'+
        JSON.parse(localStorage.getItem('user')).id+':1:v3')), /私有|生成的用例|private-input/);
    }
    await bob.locator(review).click();
    assert.equal(await bob.locator('#caseReviewRows [data-case-select]').count(),0);
    await alice.locator('[data-ai-select-all]').check();
    await alice.locator('#moveAICases').click();
    await alice.locator('#caseMoveDialog [type=submit]').click();
    await alice.locator('#caseReviewRows').getByText('账号1生成的用例1').waitFor();
    await bob.locator(generator).click();
    await bob.locator(review).click();
    await bob.locator('#caseReviewRows').getByText('账号1生成的用例1').waitFor();
    assert.doesNotMatch(await bob.locator('#caseReviewRows').innerText(), /账号2/);
    await bob.locator(generator).click();
    assert.doesNotMatch(await bob.locator('#aiJobRows').innerText(), /账号1/);

    // The same browser and project switch users while a generation is in flight.
    await alice.locator(generator).click();
    await alice.locator(form+' [name=source_url]').fill('https://example.test/private');
    await alice.locator('#aiSourceFile').setInputFiles({name:'个人需求.txt',mimeType:'text/plain',buffer:Buffer.from('需求')});
    await submit(alice);
    await alice.locator('#userAvatarButton').click();
    await alice.locator('#logoutButton').click();
    await alice.locator('#halo-username').fill('bob');
    await alice.locator('#halo-password').fill('test-password');
    await alice.locator('#halo-submit').click();
    await alice.locator(generator).click();
    await alice.locator('#aiJobRows').getByText('账号2生成的用例2').waitFor();
    assert.equal(await alice.locator(form+' [name=feature_name]').inputValue(),'');
    assert.equal(await alice.locator(form+' [name=source_url]').inputValue(),'');
    assert.equal(await alice.locator('#aiSourceFileName').innerText(),'未选择任何文件');
    assert.equal(await alice.locator('#aiGenerateSubmit').isEnabled(),true);
    await submit(alice);
    const oldResponse = alice.waitForResponse(caseURL);
    pending[2].resolve();
    await (await oldResponse).finished();
    await alice.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await alice.locator('#aiGenerateSubmit').isDisabled(),true);
    assert.doesNotMatch(await alice.locator('#aiJobRows').innerText(), /账号1/);
    pending[3].resolve();
    await alice.locator('#aiJobRows').getByText('账号2生成的用例4').waitFor();
    assert.doesNotMatch(await alice.locator('#aiJobRows').innerText(), /账号1/);
    assert.deepEqual(errors,[]);
    console.log('PASS two accounts generate concurrently, share only after review submission and isolate a stale response across same-browser login');
  } finally {
    pending.forEach(request => request.resolve());
    await browser.close();
  }
})().catch(error => {console.error(error);process.exitCode=1;});
