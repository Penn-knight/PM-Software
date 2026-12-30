const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1800, height:950}, timezoneId:'America/Los_Angeles'});
    // Cross midnight in Shanghai while the browser's local date is still Nov 24.
    const testTime = new Date('2026-11-24T23:59:00+08:00');
    await page.clock.install({time:testTime});
    page.setDefaultTimeout(6000);
    const user = {id:1, username:'owner', company_role:'admin', status:'active'};
    const grants = {'field:update':true};
    const dateCases = [
      {status:'new', start_date:'2026-11-23', due_date:'2026-11-26', expected:'scheduled', before:'昨天 - 周四', after:'周一 - 明天'},
      {status:'in_progress', due_date:'2026-11-25', expected:'scheduled', before:'截止 明天', after:'截止 今天'},
      {status:'fixed', start_date:'2026-11-17', due_date:'2026-11-24', expected:'overdue', before:'上周二 - 今天', after:'11/17 - 昨天'},
      {status:'fixed', start_date:'2026-12-02', due_date:'2026-12-03', expected:'scheduled', before:'12/2 - 12/3', after:'下周三 - 12/3'},
      {status:'closed', start_date:'2026-11-22', due_date:'2026-11-24', expected:'closed', before:'上周日 - 今天', after:'上周日 - 昨天'},
      {status:'new', expected:'empty', before:'未设置时间', after:'未设置时间'},
      {status:'new', start_date:'2026-11-30', expected:'scheduled', before:'下周一 起', after:'下周一 起'},
    ];
    const priorities = ['P0', 'P1', 'P2', 'P3', 'P0', 'P4', 'P1'];
    const tasks = dateCases.map(({status, start_date, due_date}, i) => ({
      id:101 + i, title:'任务 ' + i, project_id:1, priority:priorities[i], status, created_by:1, assignee_id:1, start_date, due_date,
    }));
    const bugCases = [
      {priority:'P0', severity:'critical', border:'P1'},
      {priority:'P1', severity:'major', border:'normal'},
      {priority:'P2', severity:'critical', border:'P1'},
      {priority:'P3', severity:'blocker', border:'P0'},
      {priority:'P0', severity:'blocker', border:'P0'},
      {priority:'P4', severity:'minor', border:'normal'},
      {priority:'P0', severity:'major', border:'normal'},
    ];
    const bugs = tasks.map((task, i) => ({...task, title:'缺陷 ' + task.id, priority:bugCases[i].priority, severity:bugCases[i].severity}));
    const bugBorders = new Map(bugs.map((bug, i) => [bug.id, bugCases[i].border]));
    tasks[0].comment_count = 3;
    tasks[3].comment_count = 1;
    bugs[0].comment_count = 2;
    bugs[1].comment_count = 0;
    const subtasks = [
      {...tasks[0], id:108, parent_task_id:101, title:'联调子任务', status:'in_progress', comment_count:8},
      {...tasks[0], id:109, parent_task_id:101, title:'已关闭子任务', status:'closed', comment_count:0},
      {...tasks[0], id:110, parent_task_id:108, title:'接口验收孙任务', status:'closed', comment_count:5},
      {...tasks[0], id:111, parent_task_id:103, title:'未完成子任务', status:'deferred', comment_count:1},
    ];
    const fieldConfigurations = [];
    const statusWrites = [];
    let rejectStatusAfter = null;
    const now = Math.floor(testTime.getTime() / 1000);
    let session = 0, renewal = 0;
    const token = () => Buffer.from(JSON.stringify({
      user_id:1, session_id:'session-' + session, expires_at:now + 1800 + renewal, absolute_expiry:now + 28800,
    })).toString('base64url') + '.fixture';
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://board.test') return route.abort();
      if (url.pathname === '/api/v1/auth/login') {
        session++;
        return route.fulfill({json:{user, token:token()}});
      }
      if (url.pathname === '/api/v1/auth/refresh') {
        renewal++;
        return route.fulfill({json:{user, token:token()}});
      }
      const boardPath = url.pathname.match(/^\/api\/v1\/projects\/1\/(tasks|bugs)\/board$/);
      if (boardPath) {
        const collection = boardPath[1];
        const rows = collection === 'bugs' ? bugs : [...tasks, ...subtasks];
        const columns = [...new Set(rows.map(row => row.status))].map(status => {
          const items = rows.filter(row => row.status === status);
          return {status, count:items.length, [collection]:items};
        });
        return route.fulfill({json:{columns}});
      }
      const statusPath = url.pathname.match(/^\/api\/v1\/(tasks|bugs)\/(\d+)\/status$/);
      if (statusPath && route.request().method() === 'PATCH') {
        const [, collection, id] = statusPath;
        const item = (collection === 'tasks' ? tasks : bugs).find(row => row.id === Number(id));
        const status = route.request().postDataJSON().status;
        statusWrites.push({collection, id:Number(id), status});
        if (rejectStatusAfter) {
          const pending = rejectStatusAfter;
          rejectStatusAfter = null;
          return pending.then(() => route.fulfill({status:409, json:{error:'状态流转失败'}}));
        }
        item.status = status;
        return route.fulfill({json:{[collection === 'tasks' ? 'task' : 'bug']:item}});
      }
      const detailPath = url.pathname.match(/^\/api\/v1\/(tasks|bugs)\/(\d+)$/);
      if (detailPath && route.request().method() === 'GET') {
        const [, collection, id] = detailPath;
        const item = (collection === 'tasks' ? tasks : bugs).find(item => item.id === Number(id));
        return route.fulfill({json:{[collection === 'tasks' ? 'task' : 'bug']:item, comments:[], attachments:[], subtasks:[]}});
      }
      if (url.pathname.startsWith('/api/')) {
        return route.fulfill({json:{
          user, projects:[{id:1,name:'项目',owner_id:1,permission_actor_id:user.id,effective_permissions:grants}], users:[user], members:[{user_id:1}],
          tasks:[...tasks, ...subtasks], bugs, task_lists:[], task_groups:[], bug_lists:[], bug_groups:[], field_configurations:fieldConfigurations,
          versions:[], modules:[], notifications:[], activity_logs:[], test_cases:[], test_runs:[],
          permissions:[], matrix:{version:1,grants:{}}, effective_permissions:grants,
        }});
      }
      return route.fulfill({path:path.join(__dirname, '..', url.pathname === '/' ? 'index.html' : url.pathname)});
    });
    async function login() {
      await page.locator('#halo-username').fill(user.username);
      await page.locator('#halo-password').fill('fixture-password');
      await page.locator('#halo-submit').click();
      await page.locator('#dashboardView.active').waitFor();
      await page.waitForLoadState('networkidle');
    }
    const open = kind => page.locator('.rail-item[data-view="' + kind + 's"]').click();
    const toggle = (kind, mode) => page.locator('[data-work-display-switch="' + kind + '"] [data-display-mode="' + mode + '"]');
    async function verifyMode(kind, mode) {
      const pane = page.locator('#' + kind + 'InlineBoardPane');
      const table = page.locator('#' + kind + 'Table');
      await (mode === 'board' ? pane : table).waitFor();
      assert.equal(await toggle(kind, mode).getAttribute('aria-pressed'), 'true');
      assert.equal(await toggle(kind, mode === 'board' ? 'list' : 'board').getAttribute('aria-pressed'), 'false');
      assert.equal(await table.isVisible(), mode === 'list');
      assert.equal(await pane.isVisible(), mode === 'board');
    }
    async function verifyTaskListHierarchy() {
      const row = id => page.locator('#taskRows tr[data-task-id="' + id + '"]');
      for (const [parentID, childID] of [[101,108], [108,110]]) {
        const toggle = row(parentID).locator('[data-task-tree-toggle]');
        if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
        await row(childID).waitFor();
      }
      await row(101).locator('[data-task-tree-toggle]').click();
      await row(110).waitFor({state:'hidden'});
    }
    async function verifyBoardMetrics(kind) {
      const board = page.locator('#' + kind + 'InlineBoardPane');
      const card = id => board.locator('[data-mac-board-id="' + id + '"]');
      const parent = card(101);
      await parent.waitFor();
      const columns = await board.locator('[data-mac-board-col]').evaluateAll(nodes => nodes.map(node => ({
        shown:Number(node.querySelector('.board-col-count').textContent),
        ids:[...node.querySelectorAll('[data-mac-board-id]')].map(card => Number(card.dataset.macBoardId)),
      })));
      for (const col of columns) assert.equal(col.shown, col.ids.length);
      assert.deepEqual(columns.flatMap(col => col.ids).sort((a,b) => a-b), (kind === 'task' ? tasks : bugs).map(item => item.id));
      const expected = kind === 'task'
        ? [['subtask-count', '子任务完成1/2', '1/2'], ['comment-count', '评论3条', '3']]
        : [['comment-count', '评论2条', '2']];
      const dates = await parent.locator('.board-card-dates').boundingBox();
      assert.ok(dates);
      assert.equal(await parent.locator('[data-task-tree-icon]').count(), expected.length);
      for (const [icon, label, count] of expected) {
        const metric = parent.getByRole('img', {name:label, exact:true});
        assert.equal((await metric.innerText()).replace(/\s/g, ''), count);
        const bounds = await metric.locator('[data-task-tree-icon="' + icon + '"]').boundingBox();
        assert.ok(bounds && bounds.y >= dates.y + dates.height - 1, label + ' must be visible below the date');
      }
      assert.equal(await card(102).locator('[data-task-tree-icon]').count(), 0, 'zero and missing counts produce no icons');
      if (kind === 'task') {
        assert.equal(await card(103).locator('[data-task-tree-icon]').count(), 1);
        await card(103).getByRole('img', {name:'子任务完成0/1'}).waitFor();
        assert.equal(await card(104).locator('[data-task-tree-icon]').count(), 1);
        await card(104).getByRole('img', {name:'评论1条'}).waitFor();
        await page.getByRole('button', {name:'搜索任务', exact:true}).click();
        const search = page.locator('#taskInlineSearch');
        await search.fill(subtasks[2].title);
        await card(102).waitFor({state:'hidden'});
        assert.deepEqual(await board.locator('[data-mac-board-id]').evaluateAll(cards => cards.map(node => Number(node.dataset.macBoardId))), [101]);
        await parent.getByRole('img', {name:'子任务完成1/2'}).waitFor();
        await search.fill('');
        await card(102).waitFor();
      }
    }
    async function verifyActivitySwitch(kind, previousMode) {
      const switcher = page.locator('[data-work-display-switch="' + kind + '"]');
      const navigation = filter => page.locator('[data-' + kind + '-center-filter="' + filter + '"]');
      await switcher.waitFor();
      await navigation('activity').click();
      await page.locator('#' + kind + 'ActivityTimeline').waitFor();
      assert.equal(await switcher.isVisible(), false);
      assert.equal(await switcher.boundingBox(), null, 'hidden switch must leave no space in the header');
      assert.equal(await switcher.evaluate(group => [...group.querySelectorAll('button')].some(button => {
        button.focus();
        return document.activeElement === button;
      })), false, 'neither view option can take keyboard focus in activity');
      await navigation('all').click();
      await switcher.waitFor();
      await verifyMode(kind, previousMode);
    }
    async function verifyBorders(kind, items, legacy = false) {
      const cards = legacy ? page.locator('#' + kind + 'BoardColumns [data-board-' + kind + '-id]')
        : page.locator('#' + kind + 'InlineBoardPane [data-mac-board-id]');
      await cards.first().waitFor({state:legacy ? 'attached' : 'visible'});
      await cards.evaluateAll(cards => Promise.all(cards.flatMap(card =>
        card.getAnimations().filter(animation => animation instanceof CSSTransition).map(animation => animation.finished)
      )));
      const actual = await cards.evaluateAll(cards => Object.fromEntries(cards.map(card => {
        const css = getComputedStyle(card);
        return [card.dataset.macBoardId || card.dataset.boardBugId || card.dataset.boardTaskId, {
          closed:card.classList.contains('is-closed'),
          borders:[css.borderTopColor,css.borderRightColor,css.borderBottomColor,css.borderLeftColor],
        }];
      })));
      if (legacy) {
        assert.deepEqual(Object.keys(actual).map(Number).sort((a,b) => a-b), items.map(item => item.id).sort((a,b) => a-b));
        const first = page.locator('#' + kind + 'BoardColumns [data-board-' + kind + '-id="101"]');
        const counter = kind === 'task' ? '子任务完成1/2' : '评论2条';
        assert.equal(await first.locator('[role="img"][aria-label="' + counter + '"]').count(), 1);
      }
      const palette = await page.evaluate(() => {
        const probe = document.createElement('span');
        document.body.append(probe);
        const tokens = {P0:'--board-border-urgent', P1:'--board-border-high', normal:'--mac-hairline', closed:'--mac-hairline-strong'};
        const colors = Object.fromEntries(Object.entries(tokens).map(([key, token]) => {
          probe.style.color = 'var(' + token + ')';
          return [key, getComputedStyle(probe).color];
        }));
        probe.remove();
        return colors;
      });
      for (const item of items) {
        const closed = item.status === 'closed';
        assert.equal(actual[item.id].closed, closed, kind + ' #' + item.id);
        const color = closed ? palette.closed : (palette[kind === 'bug' ? bugBorders.get(item.id) : item.priority] || palette.normal);
        assert.deepEqual(actual[item.id].borders, Array(4).fill(color), (legacy ? 'legacy ' : '') + kind + ' #' + item.id + ' border');
        if (!legacy) await compareRowAndCard(kind, item.id, closed);
      }
    }
    async function compareRowAndCard(kind, id, closed) {
      const comparisons = await page.evaluate(({kind, id, closed}) => {
        const card = document.querySelector('#' + kind + 'InlineBoardPane [data-mac-board-id="' + id + '"]');
        const row = document.querySelector('#' + kind + 'Rows tr[data-' + kind + '-id="' + id + '"]');
        const field = key => kind === 'task' ? '[data-task-field-key="' + key + '"]' : '[data-bug-column-key="' + key + '"]';
        const pairs = [
          ['priority', '.board-card-tags .task-priority-badge:last-child', field('priority') + ' .task-priority-badge', true],
          ['avatar', '.board-card-assignee .task-table-member-avatar', field('assignee') + ' .task-table-member-avatar', true],
        ];
        if (closed) {
          pairs.push(['ID', '.board-card-id > span', field(kind === 'task' ? 'task-id' : 'number')]);
          pairs.push(['title', '.board-card-title', kind === 'task' ? '.task-title-inline-edit' : '.bug-list-name-text']);
          pairs.push(['member tag', '.board-card-assignee .task-table-member-tag', field('assignee') + ' .task-table-member-tag', true]);
          pairs.push(['assignee', '.board-card-assignee .task-table-member-name', field('assignee') + ' .task-table-member-name']);
          pairs.push(['due date', '.board-card-dates > span', '[data-date-field-key="due_date"]']);
          if (kind === 'bug') pairs.push(['severity', '.board-card-tags > :first-child', field('severity') + ' .status-pill', true]);
        }
        function appearance(container, selector, includeFill) {
          const element = container.querySelector(selector);
          if (!element) throw new Error('Missing ' + kind + ' #' + id + ' ' + selector);
          let opacity = 1;
          const filters = [];
          for (let node = element; node !== container.parentElement; node = node.parentElement) {
            const style = getComputedStyle(node);
            opacity *= Number(style.opacity);
            if (style.filter !== 'none') filters.push(style.filter);
          }
          const style = getComputedStyle(element);
          const size = element.matches('.task-table-member-avatar') ? [style.width, style.height] : undefined;
          return {color:style.color, background:includeFill ? style.backgroundColor : undefined, opacity, filters, size};
        }
        return pairs.map(([field, onCard, inList, includeFill]) => ({
          field, card:appearance(card, onCard, includeFill), list:appearance(row, inList, includeFill),
        }));
      }, {kind, id, closed});
      for (const result of comparisons) {
        assert.deepEqual(result.card, result.list, kind + ' #' + id + ' ' + result.field);
      }
    }
    async function verifyBoardMidnight(kind) {
      const board = page.locator('#' + kind + 'InlineBoardPane');
      const badge = index => board.locator('[data-mac-board-id="' + tasks[index].id + '"] .board-card-dates');
      await badge(1).and(board.locator('.is-scheduled')).waitFor();
      await badge(2).and(board.locator('.is-scheduled')).waitFor();
      for (const [index, {before}] of dateCases.entries()) assert.equal(await badge(index).innerText(), before);
      // Trigger the scheduled midnight refresh as the simulated clock crosses the boundary.
      await page.clock.fastForward(6 * 60_000);
      await badge(2).and(board.locator('.is-overdue')).waitFor();
      assert.equal(await badge(1).and(board.locator('.is-overdue')).count(), 0, 'a date-only deadline is still open today');
      for (const [index, {after}] of dateCases.entries()) assert.equal(await badge(index).innerText(), after);
    }
    async function verifyDateBadges(kind) {
      const board = page.locator('#' + kind + 'InlineBoardPane');
      const palette = await board.evaluate(board => {
        const probe = document.createElement('span');
        board.append(probe);
        const pairs = {};
        for (const [state, color] of Object.entries({scheduled:'green', overdue:'red', closed:'gray'})) {
          probe.style.backgroundColor = 'var(--mac-tag-' + color + '-bg)';
          probe.style.color = 'var(--mac-tag-' + color + '-fg)';
          pairs[state] = [getComputedStyle(probe).backgroundColor, getComputedStyle(probe).color];
        }
        probe.remove();
        return pairs;
      });
      for (const [index, {expected}] of dateCases.entries()) {
        const badge = board.locator('[data-mac-board-id="' + tasks[index].id + '"] .board-card-dates');
        const actual = await badge.evaluate(node => {
          const style = getComputedStyle(node);
          return {classes:[...node.classList], colors:[style.backgroundColor, style.color], text:node.textContent};
        });
        assert.ok(actual.classes.includes('is-' + expected), kind + ' #' + tasks[index].id);
        assert.doesNotMatch(actual.text, /已逾期/);
        if (expected === 'empty') {
          assert.equal(actual.text, '未设置时间');
          assert.equal(actual.colors[0], 'rgba(0, 0, 0, 0)');
        } else if (expected === 'closed') {
          assert.equal(actual.colors[0], palette.closed[0]);
        } else {
          assert.deepEqual(actual.colors, palette[expected], kind + ' ' + expected);
        }
      }
    }
    async function verifySundayToMonday(kind) {
      const board = page.locator('#' + kind + 'InlineBoardPane');
      const date = id => board.locator('[data-mac-board-id="' + id + '"] .board-card-dates');
      await page.clock.setSystemTime(new Date('2026-11-22T23:59:00+08:00'));
      await page.reload({waitUntil:'networkidle'});
      await date(101).getByText('明天 - 下周四', {exact:true}).waitFor();
      await date(105).getByText('今天 - 下周二', {exact:true}).waitFor();
      await page.clock.fastForward(2 * 60_000);
      await date(101).getByText('今天 - 周四', {exact:true}).waitFor();
      await date(105).getByText('昨天 - 明天', {exact:true}).waitFor();
    }
    async function reopenCard(kind, items) {
      const board = page.locator('#' + kind + 'InlineBoardPane');
      const card = '[data-mac-board-id="105"]';
      const source = board.locator('[data-mac-board-col="closed"] ' + card);
      const destination = board.locator('[data-mac-board-col="in_progress"]');
      const previousWrites = statusWrites.length;
      await source.dragTo(destination.locator('.board-column-head'));
      await destination.locator(card + ' .board-card-dates.is-overdue').waitFor();
      assert.equal(items.find(item => item.id === 105).status, 'in_progress');
      assert.deepEqual(statusWrites.slice(previousWrites), [{collection:kind + 's', id:105, status:'in_progress'}]);
      assert.equal(await page.locator('#' + kind + 'DetailDrawer.is-open').count(), 0);
      await verifyBorders(kind, items);
    }
    async function verifyPointerDrag() {
      const board = page.locator('#taskInlineBoardPane');
      const sourceColumn = board.locator('[data-mac-board-col="new"]');
      const source = sourceColumn.locator('[data-mac-board-id="101"]');
      const destination = board.locator('[data-mac-board-col="in_progress"]');
      const targetCard = destination.locator('[data-mac-board-id="102"]');
      const preview = page.locator('.board-drag-preview');
      const destinationActive = board.locator('[data-mac-board-col="in_progress"].is-board-drop-target');
      const emptyColumn = board.locator('[data-mac-board-col="deferred"]');
      const drawer = page.locator('#taskDetailDrawer.is-open');
      const handle = source.locator('[data-board-drag-handle]');
      const statusDialog = page.getByRole('dialog', {name:'更改状态'});
      async function expectTaskCardCorners(showGrip) {
        const owner = source.locator('.board-card-footer > .board-card-assignee .task-table-member-tag');
        const tags = source.locator('.board-card-tags');
        const counts = source.locator('.board-card-footer-meta .board-card-counts');
        const [card, member, grip, title, dates, tagBox, countBox] = await Promise.all([
          source.boundingBox(), owner.boundingBox(), handle.boundingBox(),
          source.locator('.board-card-title').boundingBox(), source.locator('.board-card-dates').boundingBox(),
          tags.boundingBox(), counts.boundingBox(),
        ]);
        assert.ok(card && member && title && dates && tagBox, 'assignee, title, dates and priority tags must be visible without hovering');
        const right = card.x + card.width;
        assert.ok(tagBox.y >= dates.y + dates.height - 1, 'priority/severity tags belong above the divider below dates');
        assert.ok(member.x < card.x + card.width / 2 && member.y >= tagBox.y + tagBox.height,
          'assignee belongs at the lower left, below the divider and tags');
        if (countBox) {
          assert.ok(countBox.x >= member.x + member.width - 1 && Math.abs(countBox.y - member.y) <= 8,
            'subtask/comment counts belong at the lower right across from assignee');
        }
        if (!showGrip) {
          assert.equal(grip, null, 'mouse-only desktops drag the card itself');
          return;
        }
        assert.ok(grip && grip.x >= card.x + card.width / 2 && grip.y + grip.height / 2 >= dates.y + dates.height
          && right - grip.x - grip.width <= 32 && card.y + card.height - grip.y - grip.height <= 32,
          'grip belongs at the lower right, below the dates');
        assert.equal(await handle.locator('svg circle:visible').count(), 6);
      }
      async function expectStatusDialog() {
        await statusDialog.waitFor();
        assert.equal(await drawer.count(), 0, 'using the grip must not open the task details');
        await statusDialog.getByRole('button',{name:'取消'}).click();
        await statusDialog.waitFor({state:'hidden'});
      }
      async function center(locator) {
        const bounds = await locator.boundingBox();
        assert.ok(bounds, 'expected visible drag target');
        return {x:bounds.x + bounds.width / 2, y:bounds.y + bounds.height / 2};
      }
      async function pointAt(locator) {
        const point = await center(locator);
        await page.mouse.move(point.x, point.y, {steps:5});
        return point;
      }
      async function previewBounds() {
        return preview.evaluate(node => new Promise(resolve => requestAnimationFrame(() => {
          const {x, y} = node.getBoundingClientRect();
          resolve({x, y});
        })));
      }
      async function grab() {
        await source.scrollIntoViewIfNeeded();
        const point = await pointAt(source.locator('.board-card-title'));
        await page.mouse.down();
        await page.mouse.move(point.x + 15, point.y + 2, {steps:3});
        await preview.waitFor();
        assert.equal(await source.evaluate(card => card.classList.contains('is-board-drag-source')), true);
        assert.equal(await preview.evaluate(node => getComputedStyle(node).pointerEvents), 'none');
      }
      async function expectReleased() {
        await preview.waitFor({state:'detached'});
        assert.equal(await board.locator('.is-board-drag-source, .is-board-drop-target').count(), 0);
        assert.equal(await drawer.count(), 0, 'releasing a drag must not open the detail drawer');
        assert.equal(await source.count(), 1);
      }

      const writesBeforeDrag = statusWrites.length;
      await expectTaskCardCorners(false);
      await grab();
      const titlePoint = await pointAt(targetCard.locator('.board-card-title'));
      await destinationActive.waitFor();
      const hintVisible = await destination.evaluate(column => [column, ...column.querySelectorAll('*')].some(node =>
        ['::after', '::before'].some(pseudo => {
          const style = getComputedStyle(node, pseudo);
          return style.content.includes('松开进入此处') && style.display !== 'none' && style.visibility !== 'hidden';
        })
      ));
      assert.equal(hintVisible, true, 'the active column shows where the card will land');
      const observer = await destination.evaluateHandle(node => {
        let interrupted = false;
        const observer = new MutationObserver(records => {
          if (records.some(record => !record.oldValue.split(/\s+/).includes('is-board-drop-target'))) interrupted = true;
        });
        observer.observe(node, {attributeFilter:['class'], attributeOldValue:true});
        return () => { observer.disconnect(); return interrupted; };
      });
      const previewAtTitle = await previewBounds();
      await pointAt(targetCard.locator('.board-card-dates'));
      const assigneePoint = await pointAt(targetCard.locator('.board-card-assignee'));
      const previewAtAssignee = await previewBounds();
      for (const axis of ['x', 'y']) {
        assert.ok(Math.abs((previewAtAssignee[axis] - previewAtTitle[axis]) - (assigneePoint[axis] - titlePoint[axis])) <= 3,
          'drag preview tracks pointer on ' + axis + ': ' + JSON.stringify({previewAtTitle, titlePoint, previewAtAssignee, assigneePoint}));
      }
      assert.equal(await observer.evaluate(stop => stop()), false, 'crossing card children must keep the target highlighted');
      await observer.dispose();
      const columnBox = await destination.boundingBox();
      const lastCardBox = await targetCard.boundingBox();
      const blankY = lastCardBox.y + lastCardBox.height + 35;
      await page.mouse.move(columnBox.x + columnBox.width / 2, blankY, {steps:4});
      await destinationActive.waitFor();
      assert.equal(await emptyColumn.locator('.board-card').count(), 0);
      const emptyBox = await emptyColumn.boundingBox();
      await page.mouse.move(emptyBox.x + emptyBox.width / 2, blankY, {steps:4});
      await board.locator('[data-mac-board-col="deferred"].is-board-drop-target').waitFor();
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expectReleased();

      await grab();
      await pointAt(sourceColumn.locator('.board-column-head'));
      await page.mouse.up();
      await expectReleased();
      await grab();
      await page.mouse.move(400, 25, {steps:6});
      await page.mouse.up();
      await expectReleased();
      assert.equal(statusWrites.length, writesBeforeDrag, 'Escape, same-column and outside drops must not write');

      await grab();
      await pointAt(targetCard.locator('.board-card-title'));
      await destinationActive.waitFor();
      let rejectSave;
      rejectStatusAfter = new Promise(resolve => { rejectSave = resolve; });
      const rejected = page.waitForResponse(response => response.url().endsWith('/tasks/101/status') && response.status() === 409);
      await page.mouse.up();
      await destination.locator('[data-mac-board-id="101"]').waitFor();
      rejectSave();
      await rejected;
      await source.waitFor();
      await expectReleased();
      assert.deepEqual(statusWrites.slice(writesBeforeDrag), [{collection:'tasks', id:101, status:'in_progress'}]);
      assert.equal(tasks.find(item => item.id === 101).status, 'new');
      await source.locator('.board-card-title').click();
      await drawer.waitFor();
      await drawer.locator('[data-task-detail-close]').click();
      await drawer.waitFor({state:'detached'});

      // Real touch input should scroll from the body; only the handle begins a drag.
      const touch = await page.context().newCDPSession(page);
      const sendTouch = (type, point) => touch.send('Input.dispatchTouchEvent', {type, touchPoints:point ? [point] : []});
      try {
        await touch.send('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:1});
        await expectTaskCardCorners(true);
        const title = await center(source.locator('.board-card-title'));
        await sendTouch('touchStart', title);
        await sendTouch('touchMove', {x:title.x, y:title.y - 28});
        assert.equal(await preview.count(), 0);
        await sendTouch('touchCancel');
        const grip = await center(handle);
        await sendTouch('touchStart', grip);
        await sendTouch('touchEnd');
        await expectStatusDialog();
        await sendTouch('touchStart', grip);
        await sendTouch('touchMove', {x:grip.x + 24, y:grip.y});
        await preview.waitFor();
        await sendTouch('touchMove', await center(targetCard.locator('.board-card-title')));
        await destinationActive.waitFor();
        await sendTouch('touchCancel');
        await expectReleased();
        assert.equal(statusWrites.length, writesBeforeDrag + 1, 'canceled touch gestures must not write');
        const nextGrip = sourceColumn.locator('[data-mac-board-id="106"] [data-board-drag-handle]');
        await nextGrip.scrollIntoViewIfNeeded();
        const next = await center(nextGrip);
        await sendTouch('touchStart', next);
        await sendTouch('touchMove', {x:next.x + 24, y:next.y});
        await preview.waitFor();
        await sendTouch('touchMove', await center(targetCard.locator('.board-card-title')));
        await destinationActive.waitFor();
        await sendTouch('touchEnd');
        await destination.locator('[data-mac-board-id="106"]').waitFor();
        assert.deepEqual(statusWrites.slice(writesBeforeDrag + 1), [{collection:'tasks', id:106, status:'in_progress'}]);
      } finally {
        await touch.send('Emulation.setTouchEmulationEnabled', {enabled:false});
        await touch.detach();
      }
    }
    async function verifyLongColumnScroll() {
      for (let index = 0; index < 12; index++) {
        tasks.push({...tasks[0], id:200 + index, title:'滚动测试 ' + index});
      }
      await page.reload({waitUntil:'networkidle'});
      const board = page.locator('#taskInlineBoardPane');
      const list = board.locator('[data-mac-board-col="new"] .board-card-list');
      await list.locator('[data-mac-board-id="211"]').waitFor();
      const before = await list.evaluate(node => {
        node.scrollTop = (node.scrollHeight - node.clientHeight) / 2;
        const rect = node.getBoundingClientRect();
        const card = [...node.querySelectorAll('[data-mac-board-id]')].find(item => {
          const bounds = item.getBoundingClientRect();
          return bounds.top >= rect.top && bounds.bottom <= rect.bottom;
        });
        return {top:node.scrollTop, id:card?.dataset.macBoardId};
      });
      assert.ok(before.top > 100 && before.id, 'start from a visible card halfway down a long column');
      const card = '[data-mac-board-id="' + before.id + '"]';
      const destination = board.locator('[data-mac-board-col="in_progress"]');
      const statusURL = '**/api/v1/tasks/' + before.id + '/status';
      let finishSave;
      const saving = new Promise(resolve => { finishSave = resolve; });
      await page.route(statusURL, async route => { await saving; await route.fallback(); }, {times:1});
      async function expectSameScroll(stage) {
        const position = await list.evaluate(node => ({top:node.scrollTop, max:node.scrollHeight - node.clientHeight}));
        assert.ok(Math.abs(position.top - Math.min(before.top, position.max)) <= 1,
          stage + ': expected scrollTop ' + before.top + ', got ' + position.top);
      }
      try {
        await list.locator(card).dragTo(destination.locator('.board-column-head'));
        await destination.locator(card).waitFor();
        await expectSameScroll('optimistic move');
        const optimisticCard = await destination.locator(card).elementHandle();
        const response = page.waitForResponse(statusURL);
        finishSave();
        assert.equal((await response).status(), 200);
        await page.waitForFunction(node => !node.isConnected, optimisticCard);
        await optimisticCard.dispose();
        await page.waitForLoadState('networkidle');
        await destination.locator(card).waitFor();
        await expectSameScroll('saved move');
      } finally {
        finishSave();
      }
    }
    await page.goto('http://board.test/');
    await login();
    if (process.argv.includes('--dates')) {
      for (const kind of ['task', 'bug']) {
        await page.clock.setSystemTime(testTime);
        await page.reload({waitUntil:'networkidle'});
        await open(kind);
        await toggle(kind, 'board').click();
        await verifyBoardMidnight(kind);
        for (const mode of ['light', 'dark']) {
          if (await page.locator('body').getAttribute('data-appearance') !== mode) await page.locator('#appearanceToggle').click();
          await page.waitForFunction(value => document.body.dataset.appearance === value, mode);
          await verifyBorders(kind, kind === 'task' ? tasks : bugs);
          await verifyDateBadges(kind);
        }
        await verifySundayToMonday(kind);
      }
      console.log('PASS task and bug board relative dates, seven-day boundaries, Shanghai midnight and date colors.');
      return;
    }
    await open('task');
    await verifyMode('task','list');
    await verifyTaskListHierarchy();
    await verifyActivitySwitch('task','list');
    await toggle('task','board').click();
    await verifyActivitySwitch('task','board');
    await verifyBoardMetrics('task');
    await verifyBorders('task', tasks);
    await verifyBorders('task', tasks, true);
    await verifyBoardMidnight('task');
    await verifyDateBadges('task');
    await verifyPointerDrag();
    await page.clock.setSystemTime(testTime);
    await page.reload({waitUntil:'networkidle'});
    await verifyMode('task','board');
    await open('bug');
    await verifyMode('bug','list');
    await verifyActivitySwitch('bug','list');
    await toggle('bug','board').click();
    await verifyActivitySwitch('bug','board');
    await verifyBoardMetrics('bug');
    await verifyBorders('bug', bugs);
    await verifyBorders('bug', bugs, true);
    await verifyBoardMidnight('bug');
    await verifyDateBadges('bug');
    await page.locator('#appearanceToggle').click();
    await page.waitForFunction(() => document.body.dataset.appearance === 'dark');
    await verifyBorders('bug', bugs);
    await verifyBorders('bug', bugs, true);
    await verifyDateBadges('bug');
    await open('task');
    await verifyBorders('task', tasks);
    await verifyBorders('task', tasks, true);
    await reopenCard('task', tasks);
    await toggle('task','list').click();
    await page.reload({waitUntil:'networkidle'});
    await verifyMode('task','list');
    await open('bug');
    await verifyMode('bug','board');
    bugs[0].priority = 'P4';
    const closedBug = bugs.find(bug => bug.status === 'closed');
    closedBug.severity = 'compatibility';
    bugBorders.set(closedBug.id, 'normal');
    fieldConfigurations.push({
      project_id:1, target:'bug', field_key:'severity', field_type:'single-select', version:2,
      options:[{id:'compatibility', label:'兼容性问题', color:'purple', position:0, active:true}],
    });
    await page.reload({waitUntil:'networkidle'});
    await verifyMode('bug','board');
    assert.equal(await page.locator('#bugInlineBoardPane [data-mac-board-id="105"] .status-pill').textContent(), '兼容性问题');
    await verifyBorders('bug', bugs);
    await reopenCard('bug', bugs);

    await open('task');
    await toggle('task','board').click();
    await verifyLongColumnScroll();
    await page.locator('#userAvatarButton').click();
    await page.locator('#logoutButton').click();
    await login();
    for (const kind of ['task','bug']) {
      await open(kind);
      await verifyMode(kind,'list');
    }
    assert.equal(session, 2);
    console.log('PASS: task hierarchy, board counts and layout, session views, card colors, pointer drags, error recovery and task/bug moves.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
