import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function setup(names, extras = {}) {
  const writes = [];
  const state = {
    activeProjectId: 3, projectContextRevision: 1, projects: [],
    effectivePermissions: {context: {isCurrent: () => true}, grants: {}},
    taskDetail: {task: {id: 7, project_id: 3, title: 'Original'}},
    bugDetail: {bug: {id: 8, project_id: 3, title: 'Original'}},
    tasks: [], bugs: [],
  };
  const grant = (...codes) => {
    state.effectivePermissions.grants = Object.fromEntries(codes.map(code => [code, true]));
  };
  const ctx = vm.createContext({
    state, taskEditSession: null, taskDetailCurrentRequest: 1,
    publishCreatedTask(task) { state.tasks.push(task); },
    api: async (path, options) => { writes.push({path, ...options}); return {task: {id: 7, ...options.body}}; },
    ...extras,
  });
  for (const name of ['canProjectAction', 'canEditFieldValues', ...names]) {
    const start = source.search(new RegExp('^(?:async )?function ' + name + '\\(', 'm'));
    assert.ok(start >= 0, name);
    const next = source.indexOf('\n', start);
    const end = source[next - 1] === '}' ? next : source.indexOf('\n}', start) + 2;
    vm.runInContext(source.slice(start, end), ctx);
  }
  return {ctx, grant, writes};
}

test('opened task title keeps the draft across forced blur and resumes only on a new commit', async () => {
  const handlers = {};
  const input = {
    isConnected: true, focus() {}, select() {}, setAttribute() {},
    addEventListener(type, fn) { handlers[type] = fn; },
  };
  const {ctx, grant, writes} = setup([
    'beginTaskEditSession', 'endTaskEditSession', 'commitTaskEditSession', 'beginTaskDetailTitleEdit',
  ], {
    document: {createElement: () => input}, renderTasks() {}, saveTaskCenterBootstrapCache() {},
    requestAnimationFrame: fn => fn(), refreshTaskDetailDrawer: async () => true,
  });
  grant('field:update');
  ctx.beginTaskDetailTitleEdit({dataset: {taskId: '7'}, replaceWith() {}});
  input.value = 'My draft';
  grant();
  handlers.blur();
  assert.equal(await ctx.commitTaskEditSession('enter'), false);
  assert.equal(input.value, 'My draft');
  assert.equal(ctx.taskEditSession.root, input);
  grant('field:update');
  assert.equal(writes.length, 0);
  assert.equal(await ctx.commitTaskEditSession('enter'), true);
  assert.equal(writes[0].path, '/api/v1/tasks/7/title');
  assert.equal(writes[0].body.title, 'My draft');
});

test('locking an active task description never commits or disables its draft permanently', async () => {
  const handlers = {};
  const host = {querySelector: () => ({}), addEventListener(type, fn) { handlers[type] = fn; }};
  let draft = 'Original', calls = 0;
  const {ctx, grant} = setup(['beginTaskEditSession', 'mountTaskDescriptionRichEditor'], {
    taskDetailDrawerBody: {querySelector: () => host},
    createBugRichTextEditor: () => ({getValue: () => draft, setDisabled() {}}),
    saveTaskDetailField: async () => { calls++; return true; },
  });
  grant('field:update');
  ctx.mountTaskDescriptionRichEditor(ctx.state.taskDetail.task);
  handlers.focusin();
  draft = 'Edited';
  grant();
  handlers.focusout({});
  assert.equal(await ctx.taskEditSession.commit(), false);
  assert.equal(calls, 0);
  grant('field:update');
  assert.equal(await ctx.taskEditSession.commit(), true);
  assert.equal(calls, 1);
});

test('revoked bug edits cannot autosave or discard the title without confirmation', async () => {
  const editor = {value: 'Keep this title'};
  let discard = false, confirms = 0;
  const {ctx, grant, writes} = setup([
    'commitBugDetailDraft', 'handleBugDetailFocusout', 'commitBugDetailEditor', 'readBugDetailEditorValue',
  ], {
    bugDetailEditingField: 'title', bugDetailDescriptionDraft: null, bugDetailSessionVersion: 2,
    elements: {bugDetailDrawer: {querySelector: () => editor}},
    openMacConfirm() { confirms++; return discard; },
  });
  assert.equal(ctx.handleBugDetailFocusout({}), false);
  assert.equal(await ctx.commitBugDetailDraft('title', editor.value), false);
  assert.equal(await ctx.commitBugDetailEditor({allowWhileClosing: true}), false);
  assert.equal(editor.value, 'Keep this title');
  discard = true;
  assert.equal(await ctx.commitBugDetailEditor({allowWhileClosing: true}), true);
  assert.equal(confirms, 2);
  assert.equal(writes.length, 0);
  grant('field:update');
  const saved = await ctx.commitBugDetailEditor({
    save(field, value) { writes.push({field, value}); return true; },
    track: pending => pending, restoreDraft: assert.fail,
  });
  assert.equal(saved, true);
  assert.deepEqual(writes, [{field: 'title', value: editor.value}]);
});

test('revocation blocks active inline editors and subtasks without sending partial writes', async () => {
  const {ctx, grant, writes} = setup([
    'saveTaskTitleInlineEdit', 'saveTaskTableInlineEdit', 'saveBugTableInlineEdit',
    'saveTaskDetailField', 'saveBugDetailField', 'createTaskDetailSubtask', 'saveTaskDetailSubtaskStatus',
  ], {
    taskDetailSubtaskSaving: false, taskDetailSubtaskDraft: {title: 'Draft child', assigneeID: 6},
    taskDetailSubtaskDateSettingsPayload: () => ({}), resetTaskDetailSubtaskDraft() {}, refreshTaskDetailDrawer() {},
  });
  const status = {dataset: {taskId: '11'}, checked: true};
  const form = {querySelector: () => null};
  for (const save of [ctx.saveTaskTitleInlineEdit, ctx.saveTaskTableInlineEdit, ctx.saveBugTableInlineEdit]) {
    assert.equal(await save({value: 'Draft'}), false);
  }
  assert.equal(await ctx.saveTaskDetailField(7, 'title', {value: 'Draft'}), false);
  assert.equal(await ctx.saveBugDetailField('title', 'Draft'), false);
  assert.equal(await ctx.saveTaskDetailSubtaskStatus(status), false);
  assert.equal(status.checked, false);
  assert.equal(await ctx.createTaskDetailSubtask(form), false);
  grant('task:create');
  assert.equal(await ctx.createTaskDetailSubtask(form), false);
  assert.equal(writes.length, 0);
  grant('task:create', 'task:assign');
  await ctx.createTaskDetailSubtask(form);
  assert.equal(writes[0].path, '/api/v1/projects/3/tasks');
  assert.equal(writes[0].body.title, 'Draft child');
  assert.equal(ctx.state.tasks[0].title, 'Draft child');
});

test('inline menu revocation cancels pending switches, restores subtask access and keeps text drafts', () => {
  const add = {style: {}}, platform = {open: true}, cell = {isConnected: true};
  const {ctx, grant} = setup(['syncInlineEditorPermissions', 'endTaskEditSession'], {
    elements: {
      taskRows: {querySelectorAll: () => [add], contains: root => root === cell},
      bugRows: {querySelector: () => platform},
    },
    taskTableInlineEdit: {taskID: 7, fieldKey: 'priority'}, taskTitleInlineEdit: null,
    taskEditSession: {root: cell}, taskTitleDetailTransition: {},
    bugTableInlineEdit: {bugID: 8, fieldKey: 'platforms'}, bugTableInlineIntent: {version: 1},
  });
  ctx.syncInlineEditorPermissions();
  assert.equal(ctx.taskTableInlineEdit, null);
  assert.equal(ctx.taskEditSession, null);
  assert.equal(ctx.taskTitleDetailTransition, null);
  assert.equal(platform.open, false);
  assert.equal(ctx.bugTableInlineEdit, null);
  assert.equal(ctx.bugTableInlineIntent.version, 2);
  assert.equal(add.hidden, true);
  assert.equal(add.disabled, true);
  const title = {root: cell}, bug = {bugID: 8, fieldKey: 'name'};
  ctx.taskEditSession = title;
  ctx.bugTableInlineEdit = bug;
  ctx.syncInlineEditorPermissions();
  grant('field:update', 'task:create');
  ctx.syncInlineEditorPermissions();
  assert.equal(add.hidden, false);
  assert.equal(add.disabled, false);
  assert.equal(ctx.taskEditSession, title);
  assert.equal(ctx.bugTableInlineEdit, bug);
  assert.equal(platform.open, false);
});

test('closing a priority menu leaves a simultaneous title draft intact without a table render', () => {
  const button = {dataset: {}, removeAttribute() {}};
  let replacement;
  const editor = {querySelector: () => button, closest() {}, replaceWith(node) {replacement = node;}};
  const {ctx} = setup(['syncInlineEditorPermissions'], {
    elements: {taskRows: {querySelectorAll: () => [], querySelector: () => editor}},
    taskTableInlineEdit: {taskID: 7, fieldKey: 'priority'},
    taskTitleInlineEdit: {taskID: 9, value: 'keep'}, taskTitleDetailTransition: null,
    bugTableInlineEdit: null, bugTableInlineIntent: {version: 0},
  });
  ctx.syncInlineEditorPermissions();
  assert.equal(replacement, button);
  assert.deepEqual(button.dataset, {taskInlineField: 'priority', taskId: '7'});
  assert.equal(ctx.taskTableInlineEdit, null);
  assert.equal(ctx.taskTitleInlineEdit.value, 'keep');
});

test('restored rights never save an editor that has since closed or moved to another row', async () => {
  const {ctx, grant, writes} = setup(['saveTaskTitleInlineEdit', 'saveBugTableInlineEdit'], {
    taskTitleInlineEdit: {taskID: 7}, bugTableInlineEdit: {bugID: 8, fieldKey: 'priority'},
  });
  grant('field:update');
  for (const connected of [true, false]) {
    assert.equal(await ctx.saveTaskTitleInlineEdit({
      isConnected: connected, dataset: {taskId: connected ? '123' : '7'},
    }), false);
    assert.equal(await ctx.saveBugTableInlineEdit({
      isConnected: connected, dataset: {bugId: '8', bugFieldKey: connected ? 'severity' : 'priority'},
    }), false);
  }
  assert.equal(writes.length, 0);
});

test('a bug version lookup interrupted by revocation cannot create the version or change the bug', async () => {
  const {ctx, grant, writes} = setup(['saveBugTableInlineEdit', 'bugInlineUpdateBody', 'resolveBugVersionSelection'], {
    bugTableInlineEdit: {bugID: 8, fieldKey: 'version'}, bugMutationContextEpoch: 1,
    bugFieldWriteSequence: 0, bugFieldWriteVersions: new Map(),
    bugVersionSelectOptions: () => [{id: 'configured:V2'}],
  });
  ctx.state.bugs.push(ctx.state.bugDetail.bug);
  grant('field:update');
  const input = {
    isConnected: true, dataset: {bugId: '8', bugFieldKey: 'version'}, value: 'configured:V2',
  };
  const pending = ctx.saveBugTableInlineEdit(input);
  grant();
  assert.equal(await pending, false);
  assert.deepEqual(writes, [{path: '/api/v1/projects/3/versions'}]);
  assert.equal(ctx.bugTableInlineEdit.saving, false);
  assert.equal(input.disabled, true);
  assert.equal(input.dataset.fieldPermissionDisabled, 'locked');
});

test('a rapid revoke and restore does not open a scheduled severity menu or replay a queued change', async () => {
  let openMenu, opened = 0;
  const {ctx, grant, writes} = setup([
    'startBugTableInlineEdit', 'syncInlineEditorPermissions', 'saveBugTableInlineEdit',
    'bugInlineUpdateBody', 'enqueueBugMutation',
  ], {
    taskTableInlineEdit: null, taskTitleDetailTransition: null,
    bugTableInlineEdit: null, bugTableInlineIntent: {version: 0},
    bugMutationQueues: new Map(), bugMutationContextEpoch: 1,
    bugFieldWriteSequence: 0, bugFieldWriteVersions: new Map(),
    elements: {bugRows: {querySelector() {opened++;}}},
    renderBugs() {}, requestAnimationFrame(fn) {openMenu = fn;},
  });
  ctx.state.bugs.push(ctx.state.bugDetail.bug);
  grant('field:update');
  const cycle = () => {
    grant();
    ctx.syncInlineEditorPermissions();
    grant('field:update');
    ctx.syncInlineEditorPermissions();
  };
  ctx.startBugTableInlineEdit({dataset: {bugId: '8', bugInlineField: 'severity'}});
  cycle();
  openMenu();
  assert.equal(opened, 0);
  const input = {isConnected: true, dataset: {bugId: '8', bugFieldKey: 'severity'}, value: 'critical'};
  const pending = ctx.saveBugTableInlineEdit(input);
  cycle();
  assert.equal(await pending, false);
  assert.equal(writes.length, 0);
  assert.equal(input.disabled, false);
  assert.equal(ctx.bugTableInlineEdit.saving, false);
});

test('permission locks on an open drawer preserve drafts and remain independent of pending requests', () => {
  const control = (disabled = false) => ({
    disabled, value: 'unsaved', dataset: {}, inert: false,
    hasAttribute(key) { return key === 'data-field-permission-disabled' && !!this.dataset.fieldPermissionDisabled; },
    setAttribute() {},
  });
  const title = control(), pending = control(true), finished = control(true);
  const host = {
    locked: false,
    hasAttribute() { return this.locked; },
    toggleAttribute(_, value) { this.locked = value; },
  };
  const notice = {}, composer = {}, richLocks = [];
  const drawer = {
    id: 'taskDetailDrawer',
    querySelector: selector => ({
      '[data-task-description-rich]': host,
      '[data-detail-readonly-notice]': notice,
      '[data-task-detail-subtask-form]': composer,
    })[selector],
    querySelectorAll: selector => selector.includes('.task-detail-title-input') ? [title, pending, finished] : [],
  };
  const {ctx, grant} = setup(['syncDetailEditorPermissions', 'syncFieldValuePermissions'], {
    document: {}, workItemDateControlPermission: () => null,
    taskDescriptionRichEditor: {setDisabled: value => richLocks.push(value)},
  });
  ctx.syncFieldValuePermissions(drawer);
  assert.equal(notice.hidden, false);
  assert.ok(title.disabled && composer.inert);
  finished.disabled = false;
  assert.ok(finished.inert);
  grant('field:update', 'task:create');
  ctx.syncFieldValuePermissions(drawer);
  assert.equal(notice.hidden, true);
  assert.equal(title.value, 'unsaved');
  assert.ok(!title.disabled && !composer.inert && !finished.inert && !finished.disabled);
  assert.equal(pending.disabled, true);
  assert.deepEqual(richLocks, [true, false]);
});

test('a late bug detail response cannot replace a draft opened on the cached row', async () => {
  for (const kind of ['title', 'description', 'assignee', 'saved', 'unmodified']) {
    let resolve;
    const renders = [];
    const {ctx} = setup(['openBugDetailByID'], {
      globalAssigneePicker: {activeTrigger: () => kind === 'assignee' ? {dataset:{assigneeScope:'bug-detail'}} : null},
      bugDetailReturnFocus: null, bugDetailReturnFocusID: '', bugDetailRequestToken: 4,
      beginBugDetailRequest: () => 4, bugDetailEditingField: '', bugDetailDescriptionDraft: null,
      openBugDetailDrawer: () => renders.push('open'), renderBugDetailDrawer: () => renders.push('render'),
    });
    ctx.state.bugs = [ctx.state.bugDetail.bug];
    const opening = ctx.openBugDetailByID(8, null, {request: () => new Promise(done => {resolve = done;})});
    if (kind === 'title') ctx.bugDetailEditingField = 'title';
    if (kind === 'description') ctx.bugDetailDescriptionDraft = {bugID: 8, value: 'Draft'};
    if (kind === 'saved') ctx.state.bugDetail = {bug: {id: 8, project_id: 3, title: 'Saved'}};
    resolve({bug: {id: 8, project_id: 3, title: 'Server'}});
    assert.equal(await opening, true);
    assert.deepEqual(renders, kind === 'unmodified' ? ['open', 'render'] : ['open']);
    assert.equal(ctx.state.bugDetail.bug.title, kind === 'saved' ? 'Saved' : 'Server');
  }
});

test('a queued bug assignment is checked again on dispatch after revocation', async () => {
  const {ctx, grant, writes} = setup(['saveGlobalBugAssignee', 'enqueueBugMutation'], {
    bugMutationQueues: new Map(), bugMutationContextEpoch: 1,
    bugFieldWriteSequence: 0, bugFieldWriteVersions: new Map(), globalBugAssigneeSaveSequences: new Map(),
    globalAssigneeBugForTrigger: () => ({id: 8}),
  });
  grant('field:update', 'bug:assign');
  const queued = ctx.saveGlobalBugAssignee(8, 9);
  grant('field:update');
  assert.equal(await queued, false);
  assert.equal(writes.length, 0);
  grant('field:update', 'bug:assign');
  const controller = new AbortController();
  const stale = ctx.saveGlobalBugAssignee(8, 10, controller.signal);
  controller.abort();
  assert.equal(await stale, false);
  assert.equal(writes.length, 0);
});

test('revoking assignment closes only the matching picker, preserving other drafts and field editing', () => {
  const draft = {title:'child', dueDate:'2026-12-18', assigneeID:9, panel:'assignee'};
  const button = {setAttribute(key, value) { this[key] = value; }};
  let closed = 0, removed = 0;
  const trigger = {dataset:{assigneeScope:'bug-detail', assigneeEntityType:'bug', assigneeEntityId:'8'}};
  const {ctx, grant} = setup(['syncAssigneePermissions'], {
    globalAssigneePicker: {activeTrigger: () => trigger, close: () => { closed++; }},
    taskDetailDrawer: {querySelector: sel => ({
      '[data-task-detail-subtask-assignee]': button,
      '[data-task-detail-subtask-picker="assignee"]': {remove: () => { removed++; }},
    })[sel]},
    elements:{}, taskDetailSubtaskDraft:draft, taskDetailSubtaskEditDraft:{panel:''},
  });
  grant('bug:assign', 'field:update');
  ctx.syncAssigneePermissions();
  assert.equal(closed, 0);
  assert.equal(removed, 1);
  assert.equal(button.hidden, true);
  assert.deepEqual(draft, {title:'child', dueDate:'2026-12-18', assigneeID:0, panel:''});
  grant('task:assign', 'field:update');
  ctx.syncAssigneePermissions();
  assert.equal(button.hidden, false);
  assert.equal(closed, 1);
  assert.equal(draft.assigneeID, 0);
  trigger.dataset = {assigneeScope:'task-create'};
  grant('bug:assign', 'field:update');
  ctx.syncAssigneePermissions();
  assert.equal(closed, 2);
});

test('the shared date adapter stops both an initial PUT and a conflict retry on revocation', async () => {
  const {ctx, grant, writes} = setup(['createProjectRequestContext', 'verifyDeadlinePermission', 'saveDateSetting'], {
    dateSettingRequestSequence: 0, dateSettingResourcePath: () => '/date',
    requestProjectPermissions: async () => ({effective_permissions: {'policy:deadline': true}}),
    loadDateSetting: async () => { grant(); return {version: 2}; },
    api: async () => { writes.push('PUT'); throw Object.assign(new Error('Conflict'), {data: {error: 'date_setting_conflict'}}); },
  });
  const draft = {entity_type: 'task', entity_id: 7, field_key: 'due_date', version: 1};
  const context = {
    projectID: 3, projectRevision: 1, entityType: 'task', entityID: 7, requestToken: 1,
    currentRequestToken: 1, isCurrent: () => true, baseSetting: draft,
  };
  assert.equal(await ctx.saveDateSetting(draft, context), null);
  assert.equal(writes.length, 0);
  grant('policy:deadline');
  assert.equal(await ctx.saveDateSetting(draft, context), null);
  assert.deepEqual(writes, ['PUT']);
});

function dateEditor(kind, field, permissions) {
  const {ctx, grant, writes} = setup(['createProjectRequestContext', 'verifyDeadlinePermission', 'dateSettingResourcePath', 'saveDateSetting'], {
    dateSettingRequestSequence: 0,
    document: {querySelectorAll: () => []},
    requestProjectPermissions: async (context, options) => {
      assert.equal(context.projectID, 3);
      assert.equal(options.fresh, true, 'each deadline write must bypass any older permission request');
      return {effective_permissions: await permissions()};
    },
    applyEffectivePermissions(grants, context, options) {
      assert.equal(options.live, true);
      ctx.state.effectivePermissions = {context, grants};
    },
    api: async (path, {method, body}) => {
      writes.push({method, path});
      return {date_setting: {...body, version: body.version + 1}};
    },
  });
  Object.assign(ctx.state, {dateAccessRevision: 1, token: 'member'});
  const draft = {entity_type: kind, entity_id: 7, field_key: field, version: 1, end_at: '2099-09-12T00:00:00+08:00'};
  const context = {
    projectID: 3, projectRevision: 1, entityType: kind, entityID: 7, requestToken: 1,
    currentRequestToken: 1, isCurrent: () => true, baseSetting: draft,
  };
  return {ctx, grant, writes, save: () => ctx.saveDateSetting(draft, context)};
}

test('outside clicks on old task and defect dates recheck the server before writing, independently of field editing', async () => {
  for (const kind of ['task', 'bug']) for (const field of ['due_date', 'start_date']) {
    let allowed = false;
    const {ctx, grant, writes, save} = dateEditor(kind, field, () => ({
      'policy:deadline': allowed, 'field:update': !allowed,
    }));
    grant('policy:deadline', 'field:update');
    assert.equal(await save(), null);
    assert.equal(writes.length, 0, 'a stale local grant must not reach PUT');
    assert.equal(ctx.canProjectAction('policy:deadline'), false);
    assert.equal(ctx.canEditFieldValues(), true);
    allowed = true;
    grant('policy:deadline');
    assert.equal((await save()).version, 2);
    assert.deepEqual(writes, [{method: 'PUT', path: '/api/v1/date-settings/' + kind + '/7/' + field}]);
  }
});

test('a version conflict cannot retry after server revocation even if the local grant is still true', async () => {
  let checks = 0;
  const {ctx, grant, writes, save} = dateEditor('bug', 'due_date', () => ({'policy:deadline': ++checks === 1}));
  grant('policy:deadline');
  ctx.api = async () => {
    writes.push('PUT');
    throw Object.assign(new Error('Conflict'), {data: {error: 'date_setting_conflict'}});
  };
  ctx.loadDateSetting = async () => ({version: 2});
  assert.equal(await save(), null);
  assert.equal(checks, 2);
  assert.deepEqual(writes, ['PUT']);
});

test('delayed date checks cannot authorize a previous account, project, panel or revoked draft after restoration', async () => {
  for (const change of ['token', 'projectContextRevision', 'dateAccessRevision', 'dateSettingRequestSequence']) {
    let release;
    const {ctx, grant, writes, save} = dateEditor('task', 'due_date', () => new Promise(resolve => { release = resolve; }));
    grant('policy:deadline');
    const pending = save();
    assert.equal(writes.length, 0);
    grant();
    if (change === 'dateSettingRequestSequence') ctx.dateSettingRequestSequence++;
    else ctx.state[change] = change === 'token' ? 'other-member' : 2;
    grant('policy:deadline');
    release({'policy:deadline': true});
    assert.equal(await pending, null, change);
    assert.equal(writes.length, 0, change);
  }
});

test('custom dates and defect completion time still use field access independently of deadline access', async () => {
  for (const [kind, field] of [['task', 'custom:7'], ['bug', 'closed_at']]) {
    const {grant, writes, save} = dateEditor(kind, field, assert.fail);
    grant('policy:deadline');
    assert.equal(await save(), null);
    grant('field:update');
    assert.equal((await save()).version, 2);
    assert.equal(writes.length, 1);
  }
});

test('revoking only date access closes task, defect and subtask calendars without committing unrelated fields', () => {
  for (const scope of ['task-table', 'task-detail', 'bug-table', 'bug-detail', 'task-detail-subtask-saved', 'task-detail-subtask-new', 'quick-create']) {
    const trigger = {dataset: {dateScope: scope, dateFieldKey: 'due_date'}};
    const draft = {title: 'Keep draft', parentTaskID: 7, dueDate: '2099-10-11', dateSettings: {due_date: {remind_at: '2099-10-10'}}};
    const {ctx, grant} = setup(['syncDatePermissions', 'workItemDateControlPermission'], {
      elements: {}, taskDetailDrawer: null, taskDetailSubtaskDraft: {}, taskGlobalDatePanelScope: scope,
      taskGlobalDatePanel: {activeTrigger: () => trigger, close(options) { assert.equal(options.restore, false); }},
      taskDetailSubtaskEditPending: new Map([['due_date', 'stale'], ['title', 'Keep title']]),
      taskDetailSubtaskEditDraft: {panel: 'title'}, taskQuickCreateDraft: scope === 'quick-create' ? draft : null,
      createTaskQuickCreateDraft: () => ({startDate:'2099-10-01', dueDate:'2099-10-08', dateSettings:{due_date:{remind_at:null}}}),
    });
    ctx.state.dateAccessRevision = 1;
    grant('field:update', 'task:create');
    ctx.syncDatePermissions(code => code === 'policy:deadline');
    assert.equal(ctx.taskGlobalDatePanelScope, '', scope);
    assert.equal(ctx.state.dateAccessRevision, 2);
    assert.deepEqual([...ctx.taskDetailSubtaskEditPending.keys()], ['title']);
    if (scope === 'quick-create') {
      assert.equal(draft.title, 'Keep draft');
      assert.equal(draft.dueDate, '2099-10-08');
      assert.equal(draft.dateSettings.due_date.remind_at, null);
    }
    if (scope === 'quick-create' || scope === 'task-detail-subtask-new') {
      trigger.matches = () => true;
      assert.equal(ctx.workItemDateControlPermission(trigger), false);
      grant('task:create', 'policy:deadline');
      assert.equal(ctx.workItemDateControlPermission(trigger), true);
    }
    trigger.dataset.dateFieldKey = scope.startsWith('bug') ? 'closed_at' : 'custom:7';
    ctx.taskGlobalDatePanelScope = scope;
    grant('field:update');
    ctx.syncDatePermissions(code => code === 'policy:deadline');
    assert.equal(ctx.taskGlobalDatePanelScope, scope, 'other date fields remain open');
  }
});

for (const scope of ['quick-create', 'task-detail-subtask-new']) {
  test(scope + ' rechecks both outside clicks and child creation without replaying revoked dates on restore', async () => {
    const quick = scope === 'quick-create';
    const defaults = () => ({
      startDate: '2099-09-01', dueDate: '2099-09-08',
      dateSettings: {start_date: {start_at: '2099-09-01T00:00:00+08:00'}, due_date: {end_at: '2099-09-08T23:59:59+08:00'}},
    });
    const draft = {...defaults(), projectID: 3, parentTaskID: 7, title: 'Child', assigneeID: 0};
    let panel, allowed = false;
    const {ctx, grant, writes} = setup([
      'createProjectRequestContext', 'verifyDeadlinePermission', 'syncDatePermissions',
      'openTaskDatePanel', 'openTaskDetailSubtaskDatePanel', 'saveTaskCreationRange',
      'taskDateSettingDraft', 'taskDateLegacyValue', 'taskQuickCreateDateSettingsPayload',
      'taskDetailSubtaskDateSettingsPayload', 'submitTaskQuickCreate', 'createTaskDetailSubtask',
    ], {
      elements: {}, taskGlobalDatePanel: null, taskDetailDrawer: null, taskDetailSubtaskEditPending: new Map(),
      taskDetailSubtaskEditDraft: {}, taskDetailSubtaskDraft: quick ? {} : draft, taskQuickCreateDraft: quick ? draft : null,
      taskDetailSubtaskDueSetting: defaults().dateSettings.due_date, workItemCreationDates: defaults, createTaskQuickCreateDraft: defaults,
      taskQuickCreateSubmitting: false, taskDetailSubtaskSaving: false, taskCenterRevealedParentIDs: new Set(),
      syncTaskQuickCreateTitle() {}, renderTaskQuickCreateRow() {}, renderTaskDetailDrawer() {}, getTaskFieldOrder: () => [],
      publishCreatedTask() {}, refreshTaskDetailDrawer() {}, resetTaskDetailSubtaskDraft() {}, requestAnimationFrame() {},
      revealTaskGroupForCurrentView() {}, showAppToast() {}, writeLog() {},
      sharedTaskDatePanel: () => ({open(options) { panel = options; }}),
      requestProjectPermissions: async (context, options) => {
        assert.equal(context.projectID, 3);
        assert.equal(options.fresh, true);
        return {effective_permissions: {'task:create': true, 'field:update': true, 'policy:deadline': allowed}};
      },
      applyEffectivePermissions(grants, context) {
        ctx.state.effectivePermissions = {context, grants};
        ctx.syncDatePermissions(code => code === 'policy:deadline');
      },
    });
    ctx.state.dateAccessRevision = 0;
    const restore = () => grant('task:create', 'field:update', 'policy:deadline');
    const trigger = {dataset:{dateFieldKey:'due_date', dateScope:scope}};
    const open = () => quick ? ctx.openTaskDatePanel(trigger) : ctx.openTaskDetailSubtaskDatePanel(trigger);
    const submit = () => quick ? ctx.submitTaskQuickCreate() : ctx.createTaskDetailSubtask({querySelector: () => null});
    const select = ({onSave}) => onSave({
      start_at:'2099-09-01T00:00:00+08:00', end_at:'2099-09-12T18:00:00+08:00', remind_at:'2099-09-11T09:00:00+08:00',
    }, {endSelected:true});
    restore();
    await open();
    const stale = panel;
    await select(stale);
    assert.equal(draft.dueDate, '2099-09-08');
    assert.equal(await open(), false);
    allowed = true;
    restore();
    await select(stale);
    assert.equal(draft.dueDate, '2099-09-08');
    await open();
    await select(panel);
    assert.equal(draft.dueDate, '2099-09-12');
    allowed = false;
    await submit();
    assert.equal(writes.length, 0);
    assert.equal(draft.title, 'Child');
    assert.equal(draft.dueDate, '2099-09-08');
    allowed = true;
    restore();
    await open();
    assert.ok(!panel.value.remind_at);
    await select(panel);
    await submit();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].body.parent_task_id, 7);
    assert.equal(writes[0].body.due_date, '2099-09-12');
    assert.equal(writes[0].body.date_settings.due_date.remind_at, '2099-09-11T09:00:00+08:00');
  });
}

test('revoking date access restores an initially empty child deadline without adding a date', () => {
  const draft = {title: 'Draft', dateEdited: true, originalDueDate: '', dueDate: '2099-09-12'};
  const {ctx, grant} = setup(['syncDatePermissions', 'taskDateSettingDraft'], {
    taskGlobalDatePanel: null, taskDetailDrawer: null, taskDetailSubtaskEditPending: new Map(),
    taskDetailSubtaskEditDraft: {}, taskDetailSubtaskDraft: draft, taskQuickCreateDraft: null,
    taskDetailSubtaskDueSetting: {end_at: '2099-09-12T18:00:00+08:00', remind_at: '2099-09-11T09:00:00+08:00'},
  });
  grant('task:create', 'field:update');
  ctx.syncDatePermissions(code => code === 'policy:deadline');
  assert.equal(draft.title, 'Draft');
  assert.equal(draft.dueDate, '');
  assert.equal(ctx.taskDetailSubtaskDueSetting.end_at, '');
  assert.equal(ctx.taskDetailSubtaskDueSetting.remind_at, '');
});
