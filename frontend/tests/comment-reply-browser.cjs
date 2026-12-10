const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../styles-ui-system.css'), 'utf8');
const functions = [
  'syncWorkItemCommentCount', 'applyConfirmedWorkItemComment', 'workItemCommentCommit', 'createProjectRequestContext',
  'mergeTaskIntoWorkspace', 'mergeTaskCenterTask',
  'renderBugDetailComment', 'renderBugCommentThreads', 'handleBugCommentAction', 'submitBugCommentReply',
  'renderTaskDetailCommentCard', 'renderTaskCommentThreads', 'handleTaskCommentAction', 'submitTaskCommentReply',
  'submitTaskDetailCommentWithDependencies',
];
const code = functions.map(name => {
  const source = app.match(new RegExp('^(?:async )?function ' + name + '\\([\\s\\S]*?^}', 'm'));
  assert.ok(source, name);
  return source[0];
}).join('\n');

async function exercise(browser, kind) {
  const page = await browser.newPage();
  const segment = kind === 'task' ? 'Task' : 'Bug';
  try {
    await page.setContent(`<body class="ui-a-theme"><section data-${kind}-comment-section data-expanded="false"><div id="list"></div></section><output></output></body>`);
    await page.addStyleTag({ content: css });
    await page.evaluate(({ kind, segment }) => {
      const entity = { id: 1, project_id: 1, comment_count: 4 };
      const comments = Array.from({ length: 4 }, (_, i) => ({ id: i + 1, author_id: 1, content: '评论' + i }));
      window.state = {
        activeProjectId: 1, user: { id: 1 }, [kind + 's']: [{ ...entity }],
        [kind + 'Board']: [{ [kind + 's']: [{ ...entity }] }],
        [kind + 'Detail']: { [kind]: { ...entity }, comments },
      };
      Object.assign(window, {
        bugDetailSessionVersion: 1, taskDetailCurrentRequest: 1, taskEditSession: null, taskDetailDrawer: document,
        boardStatusRevision: { task: 0, bug: 0 }, openMacConfirm: async () => true,
        taskDetailCommentAuthor: () => '测试用户', detailPerson: () => null, memberAvatarAttributes: () => '',
        escapeHTML: s => String(s).replaceAll('<', '&lt;'), escapeAttribute: String,
        renderTaskDetailCommentMarkdown: String, formatDateTime: () => '', writeLog: () => {},
        renderBugDetailCommentAttachments: () => '', renderTaskDetailCommentAttachments: () => '',
        saveWorkspaceBootstrapCache: () => {}, saveTaskCenterBootstrapCache: () => {},
        commitBugListWrite: rows => { state.bugs = rows; },
        api: async (url, { body = {}, method }) => ({
          comment: { id: 5, author_id: 1, target_id: 1, parent_id: 1, ...body },
        }),
      });
      window['render' + segment + 'DetailDrawer'] = () => {
        document.querySelector('#list').innerHTML = window['render' + segment + 'CommentThreads'](state[kind + 'Detail'].comments);
      };
      window['render' + segment + 's'] = rows => { document.querySelector('output').textContent = rows[0].comment_count; };
      window['render' + segment + 'Board'] = () => {};
      document.addEventListener('click', event => {
        const btn = event.target.closest(`[data-${kind}-comment-action]`);
        if (btn) window['handle' + segment + 'CommentAction'](btn);
      });
      document.addEventListener('submit', event => {
        event.preventDefault();
        window['submit' + segment + 'CommentReply'](event.target);
      });
    }, { kind, segment });
    await page.addScriptTag({ content: code });
    await page.evaluate(segment => window['render' + segment + 'DetailDrawer'](), segment);
    assert.equal(await page.locator('.bug-comment-thread:visible').count(), 3);
    await page.locator('.bug-comment-card').first().hover();
    await page.getByRole('button', { name: '回复', exact: true }).first().click();
    await page.locator('textarea').fill('已保存的回复');
    await page.getByRole('button', { name: '保存', exact: true }).click();
    const reply = page.locator(`[data-${kind}-comment-id="5"]`);
    await reply.getByText('已保存的回复', { exact: false }).waitFor();
    assert.equal(await page.locator('output').textContent(), '5');
    await reply.hover();
    await reply.getByRole('button', { name: '编辑' }).click();
    await reply.locator('textarea').fill('修改后的回复');
    await reply.getByRole('button', { name: '保存' }).click();
    await reply.getByText('修改后的回复', { exact: false }).waitFor();
    assert.equal(await page.locator('output').textContent(), '5');
    await reply.hover();
    await reply.getByRole('button', { name: '删除' }).click();
    await reply.waitFor({ state: 'detached' });
    assert.equal(await page.locator('output').textContent(), '4');
    const count = await page.evaluate(async kind => {
      const result = { comment: { id: 6, target_id: 1, author_id: 1, content: '新的顶层评论' } };
      let finishRefresh;
      const pendingRefresh = new Promise(resolve => { finishRefresh = resolve; });
      const submitted = submitTaskDetailCommentWithDependencies({}, {
        send: async () => result, isCurrent: () => true, resetForm() {}, clearDraft() {},
        onSaved: workItemCommentCommit(kind), refresh: () => pendingRefresh,
      });
      await Promise.resolve();
      const immediate = document.querySelector('output').textContent;
      workItemCommentCommit(kind)(result);
      finishRefresh(true);
      await submitted;
      return [immediate, state[kind + 'Detail'][kind].comment_count, state[kind + 's'][0].comment_count,
        state[kind + 'Board'][0][kind + 's'][0].comment_count];
    }, kind);
    assert.deepEqual(count, ['5', 5, 5, 5]);
    const switched = await page.evaluate(kind => {
      const save = workItemCommentCommit(kind);
      state[kind + 'Detail'] = { [kind]: { id: 2, project_id: 1, comment_count: 0 }, comments: [] };
      save({ comment: { id: 7, target_id: 1 } });
      state.projectContextRevision = 1;
      save({ comment: { id: 8, target_id: 1 } });
      return [state[kind + 's'][0].comment_count, state[kind + 'Detail'].comments.length];
    }, kind);
    assert.deepEqual(switched, [6, 0]);
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    for (const kind of ['task', 'bug']) await exercise(browser, kind);
    console.log('PASS: task and bug comment counts update for publish, reply, edit, and delete');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
