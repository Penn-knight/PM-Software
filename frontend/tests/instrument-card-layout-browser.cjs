const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function request(origin, path, method, body, session) {
  return fetch(origin + path, {
    method,
    headers:{'Content-Type':'application/json', ...(session && {Authorization:'Bearer ' + session.token})},
    body:JSON.stringify(body),
  });
}

async function dragHandle(page, handle, dx, dy, whileDragging) {
  await handle.scrollIntoViewIfNeeded();
  const box = await handle.boundingBox();
  assert.ok(box, 'the selected card has a visible handle');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+dx,y+dy,{steps:16});
  if (whileDragging) await whileDragging();
  await page.mouse.up();
}

async function verifyLayout(origin) {
  const layoutPath = '/api/v1/projects/1/dashboard-layout';
  async function login(username) {
    const result = await request(origin,'/api/v1/auth/login','POST',{username,password:username+'123'});
    assert.ok(result.ok, username+' signs in');
    return result.json();
  }
  const [owner,otherOwner,member] = await Promise.all(['alice','admin','bob'].map(login));
  assert.ok((await request(origin,'/api/v1/users','POST',{
    username:'enterprise',display_name:'企业管理员',email:'enterprise@example.local',password:'enterprise123',company_role:'super_admin',
  },otherOwner)).ok);
  const admin = await login('enterprise');
  const otherProject = await request(origin,'/api/v1/projects','POST',{name:'独立项目',code:'ISOLATED'},otherOwner);
  assert.ok(otherProject.ok);
  assert.equal((await otherProject.json()).project.owner_id,otherOwner.user.id);
  assert.ok((await request(origin,'/api/v1/projects/1/members','POST',{user_id:member.user.id,role:'developer'},owner)).ok);
  assert.ok((await request(origin,'/api/v1/projects/1/tasks','POST',{title:'工作台卡片验收',priority:'P2'},owner)).ok);
  assert.ok((await request(origin,'/api/v1/projects/1/bugs','POST',{
    title:'验证仪表台面积图', type:'功能', severity:'major', priority:'P0', due_date:'2099-01-01', assignee_id:owner.user.id,
  },owner)).ok);
  const browser = await chromium.launch({channel:'chrome',headless:true});
  const errors = [];
  try {
    async function openAs(session, beforeOpen, pageOptions = {}) {
      const page = await browser.newPage({viewport:{width:1680,height:1100}, ...pageOptions});
      page.setDefaultTimeout(10000);
      page.on('pageerror',e => errors.push(e.message));
      await page.addInitScript(({token,user}) => {
        if (localStorage.getItem('token')) return;
        localStorage.setItem('token',token);
        localStorage.setItem('user',JSON.stringify(user));
        localStorage.setItem('activeProjectId','1');
        localStorage.setItem('activeView','dashboard');
        localStorage.setItem('account-theme:'+user.id,'apple');
      },session);
      if (beforeOpen) await beforeOpen(page);
      await page.goto(origin);
      if (!beforeOpen) await page.locator('#projectInstrument:not([aria-busy]) [data-card-type="task-progress"]').first().waitFor();
      return page;
    }
    async function save(page, action) {
      const [response] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === layoutPath && r.request().method() === 'PUT'),
        action(),
      ]);
      assert.equal(response.status(),200,await response.text());
      return response.json();
    }
    const cards = page => page.locator('#projectInstrument .instrument-card-slot');
    const progress = page => cards(page).filter({has:page.locator('.instrument-card-head h3',{hasText:'任务进展'})}).first();
    const addButton = page => page.getByRole('button',{name:'添加卡片',exact:true});
    const picker = page => page.locator('dialog.instrument-card-picker[open]');
    const type = (page,kind) => cards(page).and(page.locator('[data-card-type="'+kind+'"]'));
    async function selectByGrip(slot) {
      await slot.locator('.instrument-card-body').hover();
      await slot.locator('[data-card-move]').click();
    }
    const readLayout = async session => (await request(origin,layoutPath,'GET',undefined,session)).json();
    const geometry = async card => {
      const body = card.locator('.instrument-card-body');
      let previous;
      // GridStack settles moved neighbours after the server acknowledges a save.
      // Read the current DOM again each frame because the card may be remounted.
      for (let i = 0, stable = 0; i < 75; i++) {
        const measured = await body.evaluate(el => new Promise(resolve => requestAnimationFrame(() => {
          const box = el.getBoundingClientRect();
          const canvas = el.closest('.instrument-card-canvas')?.getBoundingClientRect();
          resolve(canvas && {width:box.width,height:box.height,x:box.x-canvas.x,y:box.y-canvas.y});
        })));
        stable = measured && measured.height > 0 && JSON.stringify(measured) === JSON.stringify(previous) ? stable+1 : 0;
        if (stable >= 4) return measured;
        previous = measured;
      }
      assert.fail('card geometry did not settle: '+JSON.stringify(previous));
    };

    const initial = await readLayout(owner);
    assert.equal(initial.cards,null);
    assert.equal(initial.version,0);
    const ownerPage = await openAs(owner);
    assert.equal(await ownerPage.locator('body').getAttribute('data-appearance'),'light');
    assert.equal(await ownerPage.evaluate(() => localStorage.getItem('account-theme:' + JSON.parse(localStorage.user).id)), 'apple');
    await addButton(ownerPage).waitFor();
    assert.equal(await cards(ownerPage).count(),13,'the initial layout includes all original cards');
    const progressId = await progress(ownerPage).getAttribute('data-card-id');
    const chart = progress(ownerPage);
    const chartFrame = chart.locator('.instrument-layout-frame');
    const selection = cards(ownerPage).and(ownerPage.locator('.is-selected'));
    await chart.locator('h3').hover();
    assert.equal(await chartFrame.isVisible(),false,'hover leaves the selection frame hidden');
    assert.equal(await selection.count(),0,'hover alone does not select');
    assert.equal(await chart.locator('[data-card-move]').evaluate(el => getComputedStyle(el).opacity),'1');
    await chart.locator('h3').click();
    assert.equal(await selection.count(),0,'clicking a chart title does not select the chart');
    await selectByGrip(chart);
    assert.equal(await selection.getAttribute('data-card-id'),progressId);
    assert.equal(await chartFrame.locator('i:visible').count(),4,'the selected chart shows its four corners');
    const details = type(ownerPage,'risk-table');
    const dialog = page => page.locator('dialog[data-instrument-drilldown][open]');
    const metricSlots = cards(ownerPage).filter({has:ownerPage.locator('.instrument-metric-card')});
    assert.equal(await metricSlots.count(),8);
    const shownMoreButtons = () => metricSlots.locator('[data-metric-more]').evaluateAll(buttons =>
      buttons.filter(el => el.checkVisibility({opacityProperty:true, visibilityProperty:true})).length);
    assert.equal(await shownMoreButtons(),0,'all metric menus are hidden while the pointer is outside');
    for (const slot of await metricSlots.all()) {
      const metric = slot.locator('.instrument-metric-card');
      const header = metric.locator('.instrument-metric-top');
      const more = header.locator('button[data-metric-more]');
      await metric.hover();
      assert.equal(await shownMoreButtons(),1,'only the hovered metric shows its menu button');
      assert.equal(await more.evaluate(el => getComputedStyle(el).opacity),'1');
      const [head,icon,label,button] = await Promise.all([
        header.boundingBox(), header.locator('.instrument-metric-icon').boundingBox(),
        header.locator('.instrument-metric-label').boundingBox(), more.boundingBox(),
      ]);
      assert.ok(icon.x + icon.width <= label.x && label.x + label.width <= button.x,'the icon precedes the title and the menu sits to its right');
      assert.ok(Math.abs(head.x + head.width - button.x - button.width) <= 2,'the menu aligns with the right edge of the header');
      assert.ok(Math.abs(icon.y + icon.height / 2 - button.y - button.height / 2) <= 2,'the icon and the menu share a centerline');
      assert.equal(await slot.locator('.instrument-layout-frame').isVisible(),false,'hovering a metric shows no selection frame');
      assert.equal(await slot.locator('[data-card-move]').evaluate(el => getComputedStyle(el).opacity),'1');
      assert.equal(await metric.evaluate(el => el.matches('button, a, [role="button"], [tabindex="0"], [data-drill]')),false);
      assert.equal(await metric.locator('button:not([data-metric-more]), a, [data-drill]').count(),0);
      await metric.locator('strong').click();
      assert.doesNotMatch(await slot.getAttribute('class'),/is-selected/,'clicking a metric value does not select the card');
      await selectByGrip(slot);
      assert.equal(await selection.getAttribute('data-card-id'),await slot.getAttribute('data-card-id'),'clicking a grip selects this card exclusively');
      assert.equal(await slot.locator('.instrument-layout-frame i:visible').count(),4);
      assert.equal(await dialog(ownerPage).count(),0);
      assert.match(await details.locator('h3').innerText(),/风险事项/);
      assert.deepEqual(await details.locator('tbody button').allTextContents(),['验证仪表台面积图']);
    }
    await selectByGrip(details);
    assert.equal(await shownMoreButtons(),0,'leaving the metrics hides all menu buttons');
    const bottomGaps = await details.evaluate(slot => {
      const bottom = selector => slot.querySelector(selector).getBoundingClientRect().bottom;
      const row = bottom('tbody tr:last-child');
      return [bottom('.instrument-card') - row, bottom('.instrument-layout-frame') - row];
    });
    assert.ok(bottomGaps.every(gap => Math.abs(gap) <= 2), 'selected one-row risk table bottom gaps: ' + bottomGaps);
    await selectByGrip(type(ownerPage,'bug-trend'));
    assert.equal(await selection.getAttribute('data-card-type'),'bug-trend');
    await type(ownerPage,'open-tasks').click({position:{x:2,y:30}});
    assert.equal(await selection.count(),0,'clicking the gutter clears selection');
    await chart.locator('[data-card-move]').focus();
    await ownerPage.keyboard.press('Enter');
    assert.equal(await selection.getAttribute('data-card-id'),progressId);
    await ownerPage.keyboard.press('Escape');
    assert.equal(await selection.count(),0);
    await addButton(ownerPage).click();
    const gallery = picker(ownerPage);
    assert.deepEqual(await gallery.locator('h3').allTextContents(),['图表','视图']);
    await gallery.locator('[data-picker-kind="metric"]').click();
    const withMetric = await save(ownerPage,() => gallery.locator('[data-add-card-type="risk"]').click());
    const newRisk = withMetric.cards.find(card => card.type === 'risk' && card.id !== 'risk');
    assert.ok(newRisk);
    assert.equal(await selection.count(),0,'adding a metric does not select it automatically');
    assert.equal(await gallery.getByText('调整已有指标卡',{exact:true}).count(),0);
    await gallery.locator('[data-picker-close]').click();
    const duplicateMetric = cards(ownerPage).and(ownerPage.locator('[data-card-id="'+newRisk.id+'"]'));
    const originalMetric = cards(ownerPage).and(ownerPage.locator('[data-card-id="risk"]'));
    const label = '.instrument-metric-label';
    const more = duplicateMetric.locator('[data-metric-more]');
    await addButton(ownerPage).hover();
    await duplicateMetric.locator('[data-card-move]').focus();
    await ownerPage.keyboard.press('Shift+Tab');
    assert.ok(await more.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).opacity === '1'),
      'tabbing to the menu button reveals it without hovering');
    await ownerPage.keyboard.press('Enter');
    const operations = duplicateMetric.getByRole('menu');
    const renameMetric = operations.getByRole('menuitem',{name:'重命名',exact:true});
    const removeMetric = operations.getByRole('menuitem',{name:'删除',exact:true});
    await renameMetric.waitFor();
    assert.deepEqual(await operations.getByRole('menuitem').allInnerTexts(),['重命名','删除']);
    assert.equal(await selection.count(),0,'opening the menu does not start moving the card');
    await ownerPage.keyboard.press('Escape');
    await renameMetric.waitFor({state:'hidden'});
    assert.ok(await more.evaluate(el=>document.activeElement===el),'Escape returns focus to the menu trigger');
    await duplicateMetric.locator(label).hover();
    await more.click();
    await addButton(ownerPage).hover();
    assert.equal(await more.evaluate(el => getComputedStyle(el).opacity),'1','an open menu keeps its trigger visible when the pointer leaves the card');
    await renameMetric.hover();
    await renameMetric.click();
    const renameDialog = ownerPage.getByRole('dialog',{name:'重命名卡片',exact:true});
    const nameInput = renameDialog.getByRole('textbox');
    const originalName = await originalMetric.locator(label).innerText();
    assert.equal(await nameInput.inputValue(),originalName);
    await nameInput.fill('取消的标题');
    await renameDialog.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(await duplicateMetric.locator(label).innerText(),originalName);
    await duplicateMetric.locator(label).hover();
    await more.click();
    await renameMetric.click();
    const customName = '风险 <研发 & 测试>';
    await nameInput.fill(customName);
    const renamed = await save(ownerPage,() => renameDialog.getByRole('button',{name:'保存',exact:true}).click());
    await ownerPage.reload();
    await duplicateMetric.getByText(customName,{exact:true}).waitFor();
    assert.equal(await duplicateMetric.locator(label).innerText(),customName);
    assert.equal(await originalMetric.locator(label).innerText(),originalName,'same-type cards retain independent titles');
    const renamedViewer = await openAs(member);
    await renamedViewer.getByText(customName,{exact:true}).waitFor();
    assert.equal(await renamedViewer.locator('[data-metric-more]:visible').count(),0,'viewers can see renamed cards but cannot edit them');
    await renamedViewer.close();
    const touchPage = await openAs(owner, undefined, {hasTouch:true});
    const touchRisk = type(touchPage,'risk').first();
    const touchMore = touchRisk.locator('[data-metric-more]');
    await touchMore.waitFor();
    assert.ok(await touchPage.evaluate(() => matchMedia('(hover: none)').matches));
    assert.equal(await touchMore.evaluate(el => getComputedStyle(el).opacity),'1','a touchscreen can access the menu directly');
    await touchMore.tap();
    await touchRisk.getByRole('menuitem',{name:'重命名',exact:true}).waitFor();
    await touchPage.close();
    await duplicateMetric.locator(label).hover();
    await more.click();
    const withoutMetric = await save(ownerPage,() => removeMetric.click());
    assert.deepEqual(withoutMetric.cards,renamed.cards.filter(card => card.id !== newRisk.id),'deleting a metric removes only that instance');
    await addButton(ownerPage).click();
    await gallery.locator('[data-picker-kind="line"]').click();
    const addTrend = gallery.locator('[data-add-card-type="bug-trend"]');
    const added = await save(ownerPage,() => addTrend.click());
    assert.equal(await selection.count(),0,'adding a chart does not select it automatically');
    assert.ok(await gallery.isVisible(),'the gallery stays open for further additions');
    await ownerPage.keyboard.press('Escape');
    assert.equal(await gallery.count(),0);
    assert.equal(added.cards.length,14);
    assert.equal(new Set(added.cards.map(c => c.id)).size,14);
    assert.equal(await type(ownerPage,'bug-trend').count(),2);
    const previous = added.cards.find(c=>c.id === progressId);
    await selectByGrip(progress(ownerPage));
    const selected = ownerPage.locator('.instrument-card-slot.is-selected');
    assert.equal(await selected.getAttribute('data-card-id'),progressId);
    for (const corner of ['nw','ne','sw','se']) assert(await selected.locator('.ui-resizable-'+corner).isVisible(),'corner '+corner);
    const beforeResize = await geometry(progress(ownerPage));
    const resized = await save(ownerPage,() => dragHandle(ownerPage,selected.locator('.ui-resizable-se'),-185,80));
    const size = resized.cards.find(c=>c.id === progressId);
    assert.ok(size.w < previous.w && size.h > previous.h,'dragging the corner changes both dimensions');
    const afterResize = await geometry(progress(ownerPage));
    assert.ok(afterResize.width < beforeResize.width && afterResize.height > beforeResize.height,JSON.stringify({beforeResize,afterResize}));
    const moved = await save(ownerPage,() => dragHandle(ownerPage,selected.locator('[data-card-move]'),210,65));
    const position = moved.cards.find(c=>c.id === progressId);
    assert.ok(position.x !== size.x || position.y !== size.y,'dragging the handle changes grid position');
    assert.equal(position.w,size.w);
    assert.equal(position.h,size.h);
    const box = await geometry(progress(ownerPage));
    assert.ok(box.x !== afterResize.x || box.y !== afterResize.y,JSON.stringify({box,afterResize}));
    await ownerPage.reload();
    await type(ownerPage,'bug-trend').nth(1).waitFor();
    const restored = await geometry(progress(ownerPage));
    for (const key of ['width','height','x','y']) assert.ok(Math.abs(restored[key]-box[key])<=2,'restored '+key+' '+JSON.stringify({beforeResize,afterResize,box,restored,position,size}));

    const memberPage = await openAs(member);
    await type(memberPage,'bug-trend').nth(1).waitFor();
    assert.equal((await readLayout(member)).can_edit,false);
    assert.equal(await addButton(memberPage).isVisible(),false,
      await memberPage.locator('[data-instrument-add]').evaluate(el => JSON.stringify({hidden:el.hidden,display:getComputedStyle(el).display})));
    await progress(memberPage).locator('h3').click();
    const memberMetric = type(memberPage,'open-tasks');
    assert.equal(await memberPage.locator('#projectInstrument [data-metric-more]:visible').count(),0);
    await memberMetric.locator('strong').hover();
    assert.equal(await memberMetric.locator('.instrument-layout-frame:visible').count(),0);
    await memberMetric.locator('strong').click();
    assert.equal(await dialog(memberPage).count(),0);
    assert.deepEqual(await type(memberPage,'risk-table').locator('tbody button').allTextContents(),['验证仪表台面积图']);
    assert.equal(await memberPage.locator('.instrument-card-slot.is-selected').count(),0);
    assert.equal(await memberPage.locator('[data-card-move]:visible, .ui-resizable-handle:visible').count(),0);
    await progress(memberPage).locator('[data-drill]').first().click();
    const detail = dialog(memberPage);
    await detail.getByRole('button',{name:'工作台卡片验收',exact:true}).waitFor();
    assert.deepEqual(await type(memberPage,'risk-table').locator('tbody button').allTextContents(),['验证仪表台面积图']);
    await detail.locator('[data-drilldown-close]').click();
    const denied = await request(origin,layoutPath,'PUT',{expected_version:moved.version,cards:[]},member);
    assert.equal(denied.status,403);
    assert.deepEqual((await readLayout(member)).cards,moved.cards);
    const otherPage = await openAs(otherOwner);
    assert.equal(await addButton(otherPage).isVisible(),false);
    assert.equal((await readLayout(otherOwner)).can_edit,false);
    assert.equal((await request(origin,layoutPath,'PUT',{expected_version:moved.version,cards:[]},otherOwner)).status,403);
    await otherPage.close();
    // Delay a real write from the owner's window while the administrator
    // changes the same revision in another window.
    const releaseOwner = Promise.withResolvers();
    await ownerPage.route('**/dashboard-layout', async route => {
      if (route.request().method() === 'PUT') {
        await releaseOwner.promise;
      }
      await route.continue();
    });
    await addButton(ownerPage).click();
    await picker(ownerPage).getByRole('searchbox').fill('任务进展');
    await Promise.all([
      ownerPage.waitForRequest(r => new URL(r.url()).pathname === layoutPath && r.method() === 'PUT'),
      picker(ownerPage).locator('[data-add-card-type="task-progress"]').click(),
    ]);
    const adminPage = await openAs(admin);
    const duplicate = type(adminPage,'bug-trend').last();
    await selectByGrip(duplicate);
    const removed = await save(adminPage,() => adminPage.locator('.is-selected [data-card-remove]').click());
    assert.equal(removed.cards.length,13);
    assert.equal(removed.cards.filter(c => c.type === 'bug-trend').length,1);
    assert.deepEqual((await readLayout(owner)).cards,removed.cards);
    const conflictRequest = ownerPage.waitForResponse(r => new URL(r.url()).pathname === layoutPath && r.request().method() === 'PUT');
    releaseOwner.resolve();
    const conflict = await conflictRequest;
    assert.equal(conflict.status(),409);
    await ownerPage.waitForFunction(() => document.querySelectorAll('.instrument-card-slot').length === 13);
    assert.deepEqual((await readLayout(owner)).cards,removed.cards);
    await memberPage.locator('.rail-item[data-view="projects"]').click();
    await memberPage.locator('.rail-item[data-view="dashboard"]').click();
    await memberPage.waitForFunction(() => document.querySelectorAll('.instrument-card-slot[data-card-type="bug-trend"]').length === 1);
    const adminGallery = picker(adminPage);
    await addButton(adminPage).click();
    const search = adminGallery.getByRole('searchbox');
    await search.fill('没有这种指标');
    assert.ok(await adminGallery.getByText('没有找到匹配的组件或项目指标').isVisible());
    let updated;
    for (const [name, kind] of [
      ['任务状态占比','task-status-pie'], ['缺陷趋势面积图','bug-trend-area'],
      ['任务优先级分布','task-priority-bars'], ['用例执行结果','case-execution-columns'],
    ]) {
      await search.fill(name);
      updated = await save(adminPage,() => adminGallery.locator('[data-add-card-type="' + kind + '"]').click());
    }
    await adminGallery.locator('[data-picker-close]').click();
    await adminPage.reload();
    const pie = type(adminPage,'task-status-pie');
    await pie.locator('.instrument-distribution-legend button').first().waitFor();
    assert.ok(await pie.getByRole('img',{name:'任务总数 1'}).isVisible());
    await type(adminPage,'bug-trend-area').locator('polygon').first().waitFor({state:'attached'});
    assert.equal(await type(adminPage,'bug-trend-area').locator('polygon').count(),2);
    assert.equal(await type(adminPage,'case-execution-columns').locator('.instrument-columns button').count(),3);
    await type(adminPage,'task-priority-bars').getByRole('button',{name:'中：1项'}).click();
    await dialog(adminPage).getByRole('button',{name:'工作台卡片验收',exact:true}).waitFor();
    assert.deepEqual(await type(adminPage,'risk-table').locator('tbody button').allTextContents(),['验证仪表台面积图']);
    await dialog(adminPage).locator('[data-drilldown-close]').click();
    assert.ok((await request(origin,layoutPath,'PUT',{expected_version:updated.version,cards:[]},admin)).ok);
    const releaseLayout = Promise.withResolvers();
    const coldPage = await openAs(member,async page => {
      await page.route('**/dashboard-layout',async route => {
        await releaseLayout.promise;
        await route.continue();
      });
    });
    await coldPage.waitForFunction(() => performance.getEntriesByType('resource').some(e => e.name.includes('/activity-logs?view=instrument')));
    assert.equal(await cards(coldPage).count(),0,'no default cards while the saved layout is unknown');
    assert.equal(await coldPage.locator('#projectInstrument .instrument-metric-card').count(),0);
    releaseLayout.resolve();
    await coldPage.locator('[data-layout-empty]').waitFor();
    assert.equal(await cards(coldPage).count(),0);
    const legacy = [
      {id:'moving',type:'risk',x:0,y:0,w:3,h:2},
      {id:'anchor',type:'open-bugs',x:9,y:0,w:3,h:2},
      {id:'left',type:'task-progress',x:0,y:4,w:6,h:5},
      {id:'right',type:'bug-trend',x:6,y:4,w:6,h:5},
      {id:'left-next',type:'case-summary',x:0,y:11,w:6,h:5},
      {id:'right-next',type:'bug-distribution',x:6,y:11,w:6,h:5},
    ];
    const empty = await readLayout(owner);
    const seeded = await request(origin,layoutPath,'PUT',{expected_version:empty.version,cards:legacy},owner);
    assert.ok(seeded.ok);
    const seedVersion = (await seeded.json()).version;
    const slot = (page,id) => page.locator('.instrument-card-slot[data-card-id="'+id+'"]');
    async function spacing(page,upper,lower) {
      const top = await geometry(slot(page,upper));
      const bottom = await geometry(slot(page,lower));
      return Math.round(bottom.y-top.y-top.height);
    }
    await coldPage.reload();
    await slot(coldPage,'right-next').waitFor();
    const gap = await spacing(coldPage,'anchor','right');
    assert.equal(gap,2*58+12,'the saved two-row gap survives opening the dashboard');
    assert.equal(await spacing(coldPage,'left','left-next'),gap);
    assert.equal(await spacing(coldPage,'right','right-next'),gap);
    assert.equal((await readLayout(member)).version,seedVersion,'read-only viewing cannot write a repair');

    await adminPage.reload();
    const moving = slot(adminPage,'moving');
    const left = slot(adminPage,'left');
    await addButton(adminPage).waitFor();
    const canvasWidth = await adminPage.locator('.instrument-card-canvas').evaluate(el => el.clientWidth);
    const leftBeforeMove = await geometry(left);
    const nextBeforeMove = await geometry(slot(adminPage,'left-next'));
    await moving.locator('strong').hover();
    assert.doesNotMatch(await moving.getAttribute('class'),/is-selected/);
    const relocated = await save(adminPage,() => dragHandle(adminPage,moving.locator('[data-card-move]'),canvasWidth * 6/12,0,async () => {
      assert.match(await moving.getAttribute('class'),/is-selected/,'a single press and drag selects and moves the card');
      assert.deepEqual(await geometry(left),leftBeforeMove,'the following card stays in place while dragging');
    }));
    assert.deepEqual(relocated.cards.filter(c=>c.id!=='moving'),legacy.filter(c=>c.id!=='moving'));
    assert.equal(relocated.cards.find(c=>c.id==='moving').x,6);
    assert.equal(await spacing(adminPage,'left','left-next'),gap);
    const resizedMetric = await save(adminPage,() => dragHandle(adminPage,moving.locator('.ui-resizable-se'),-canvasWidth/12,0));
    const savedMetric = resizedMetric.cards.find(c=>c.id==='moving');
    assert.equal(savedMetric.w,2,'the selected metric can be resized from its corner');
    assert.deepEqual(resizedMetric.cards.filter(c=>c.id!=='moving'),legacy.filter(c=>c.id!=='moving'));
    const metricBounds = await geometry(moving);
    await adminPage.reload();
    await addButton(adminPage).waitFor();
    assert.deepEqual(await geometry(moving),metricBounds,'the metric position and size survive reloading');
    await selectByGrip(left);
    const shortened = await save(adminPage,() => dragHandle(adminPage,left.locator('.ui-resizable-se'),0,-116));
    const shorter = shortened.cards.find(c=>c.id==='left');
    assert(shorter.h < 5);
    assert.deepEqual(shortened.cards.filter(c=>c.id!=='left'),resizedMetric.cards.filter(c=>c.id!=='left'));
    assert.equal(await spacing(adminPage,'left','left-next'),gap+(5-shorter.h)*58);
    const deleted = await save(adminPage,() => left.locator('[data-card-remove]').click());
    assert.deepEqual(deleted.cards,shortened.cards.filter(c=>c.id!=='left'));
    await coldPage.reload();
    assert.deepEqual(await geometry(slot(coldPage,'left-next')),nextBeforeMove,'the viewer sees the same position after reload');
    assert.equal(await spacing(coldPage,'anchor','right'),gap);
    const revision = (await readLayout(member)).version;
    await coldPage.setViewportSize({width:560,height:840});
    await coldPage.locator('.instrument-card-canvas.gs-1').waitFor();
    assert.equal(await spacing(coldPage,'anchor','right'),gap,'the stacked reading view preserves empty rows');
    await coldPage.setViewportSize({width:1680,height:1100});
    await coldPage.locator('.instrument-card-canvas.gs-12').waitFor();
    assert.deepEqual(await geometry(slot(coldPage,'left-next')),nextBeforeMove);
    assert.equal((await readLayout(member)).version,revision,'responsive reflow does not save a layout');
    assert.deepEqual(errors,[]);
    console.log('PASS Chrome grid: saved gaps survive live drag, shrink, removal and read-only reload.');
    console.log('PASS Google Chrome: owner adds, resizes, drags and reloads; member views and drills down; admin edits; stale writes and member edits are rejected.');
  } finally { await browser.close(); }
}

withIsolatedApp(verifyLayout).catch(error=>{ console.error(error); process.exitCode=1; });
