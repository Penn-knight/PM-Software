import { copyShareLink } from './work-item-share.js?v=3';
import { flashButtonConfirmation } from './d3motion.js?v=2';

const SECRET_MASK = '************';

export function bindProjectAPISettings(form, api, currentContext, options = {}) {
  const status = document.getElementById('apiSettingsStatus');
  const save = document.getElementById('saveProjectAPISettings');
  const aiSave = document.getElementById('saveAIServiceSettings');
  const aiBadge = document.getElementById('apiServiceStatusBadge');
  const saveButtons = [save, aiSave].filter(Boolean);
  const bindings = [...form.querySelectorAll('[data-command-bindings]')];
  const template = document.getElementById('groupBotBindings');
  for (const group of bindings) {
    const fields = template.content.cloneNode(true);
    for (const input of fields.querySelectorAll('[name]')) {
      const original = input.name;
      if (group.dataset.commandBindings) input.name = group.dataset.commandBindings + '_' + original;
      if (original === 'room_id' && group.dataset.roomHint) input.placeholder = group.dataset.roomHint;
      if (original === 'sender_id' && group.dataset.senderHint) input.placeholder = group.dataset.senderHint;
    }
    group.append(fields);
  }
  const inputs = [...form.querySelectorAll('input[name], select[name]')];
  const callbackAddresses = [...form.querySelectorAll('[data-bot-callback]')];
  const projectOptions = [...form.querySelectorAll('[data-project-option]')];
  const fieldsets = [...form.querySelectorAll('fieldset')];
  const clearButtons = new Map();
  const cleared = new Set();
  let scope, saved, responseSignature;
  let active = false, busy = false, visit = 0;
  let preparedUntil = 0, denied = false;

  function changes() {
    const result = {};
    for (const input of inputs) {
      if (input.closest('[data-feishu-transport][hidden]')) continue;
      // Even an autofilled value cannot replace a stored secret until the
      // user explicitly unlocks this field with the clear button.
      if (input.type === 'password' && saved.configured?.[input.name] && !cleared.has(input.name)) continue;
      const value = input.value.trim();
      if (input.type === 'password' ? value || cleared.has(input.name) : value !== (saved.fields[input.name] || '')) {
        result[input.name] = value;
      }
    }
    return result;
  }

  function resetSecret(input, button) {
    const configured = Boolean(saved?.configured?.[input.name]);
    const editing = configured && cleared.has(input.name);
    // Keep the fixed-length mask out of the field value and PATCH payload.
    input.value = '';
    input.readOnly = configured && !editing;
    input.placeholder = input.readOnly ? SECRET_MASK
      : editing ? '输入新值，留空保存将清除' : input.dataset.emptyHint;
    input.title = input.readOnly ? '已配置，点击「清除」后可输入新值' : '';
    button.hidden = !configured;
    button.textContent = editing ? '撤销' : '清除';
  }

  function updateSaveControls() {
    const pending = saved ? changes() : {};
    const hasChanges = Object.keys(pending).length > 0;
    const disabled = busy || !saved || !hasChanges;
    for (const button of saveButtons) {
      button.disabled = disabled;
    }
    if (aiBadge) {
      const hasAIChanges = Object.keys(pending).some(key => key.startsWith('ai_'));
      const configured = Boolean(saved?.configured?.ai_key);
      if (!saved) {
        aiBadge.hidden = true;
      } else if (hasAIChanges) {
        aiBadge.hidden = false;
        aiBadge.dataset.state = 'dirty';
        aiBadge.textContent = '有未保存修改';
      } else if (configured) {
        aiBadge.hidden = false;
        aiBadge.dataset.state = 'ready';
        aiBadge.textContent = 'API Key 已配置';
      } else {
        aiBadge.hidden = false;
        aiBadge.dataset.state = 'empty';
        aiBadge.textContent = '未配置 API Key';
      }
    }
  }

  function updateIntakeFields() {
    const channel = form.elements.intake_channel.value;
    for (const section of form.querySelectorAll('[data-feishu-transport]')) {
      section.hidden = section.dataset.feishuTransport !== form.elements.fs_transport.value;
    }
    for (const group of form.querySelectorAll('[data-intake-channel]')) {
      group.hidden = group.dataset.intakeChannel === 'any' ? !channel : group.dataset.intakeChannel !== channel;
    }
    for (const group of bindings) {
      group.querySelector('[data-wake-word]').hidden = group.querySelector('[name$="wake_mode"]').value !== 'keyword';
    }
  }

  function showSaved(data) {
    form.removeAttribute('data-awaiting-settings');
    denied = false;
    saved = { ...data, fields: { ai_name: data.ai_name, ...data.fields } };
    saved.fields.fs_transport ||= 'webhook';
    for (const group of bindings) {
      saved.fields[group.querySelector('[name$="wake_mode"]').name] ||= 'mention';
      saved.fields[group.querySelector('[name$="submit_mode"]').name] ||= 'confirm';
    }
    cleared.clear();
    form.reset();
    for (const address of callbackAddresses) {
      address.value = new URL(`/api/v1/group-bot/${scope.projectID}/${address.dataset.botCallback}`, location.origin).href;
    }
    for (const select of projectOptions) {
      const key = select.dataset.projectOption;
      const projectChoices = data.options?.[select.name] || data.options?.[key] || [];
      const choices = key === 'task_list_id' || key === 'bug_list_id'
        ? [{ id: 'choose', name: '群内选择清单' }, ...projectChoices]
        : projectChoices;
      const placeholder = select.options[0];
      placeholder.dataset.defaultLabel ||= placeholder.text;
      placeholder.text = choices.length ? placeholder.dataset.defaultLabel : {
        submitter_id: '当前项目没有可绑定的成员', task_list_id: '当前项目没有任务清单', bug_list_id: '当前项目没有缺陷清单',
      }[key] || placeholder.dataset.defaultLabel;
      select.replaceChildren(placeholder, ...choices.map(item => new Option(item.name, String(item.id))));
      const current = saved.fields[select.name];
      if (current && !choices.some(item => String(item.id) === current)) {
        select.add(new Option('原选项已不可用，请重新选择', current));
      }
    }
    for (const input of inputs) {
      if (input.type !== 'password') input.value = saved.fields[input.name] || '';
    }
    updateIntakeFields();
    clearButtons.forEach((button, input) => resetSecret(input, button));
    updateSaveControls();
    form.hidden = !active;
  }

  function applyResponse(data) {
    const signature = JSON.stringify(data);
    if (!saved || signature !== responseSignature || hasDraft()) showSaved(data);
    responseSignature = signature;
  }

  function hasDraft() {
    return cleared.size > 0 || inputs.some(input =>
      input.value !== (input.type === 'password' ? '' : saved.fields[input.name] || ''));
  }

  function clearSaved() {
    form.hidden = true;
    form.removeAttribute('data-awaiting-settings');
    form.reset();
    for (const address of callbackAddresses) address.value = '';
    updateIntakeFields();
    for (const select of projectOptions) select.options.length = 1;
    saved = null;
    responseSignature = null;
    cleared.clear();
    clearButtons.forEach((button, input) => resetSecret(input, button));
    updateSaveControls();
  }

  function setBusy(value) {
    busy = value;
    for (const fieldset of fieldsets) fieldset.disabled = value;
    updateSaveControls();
  }

  for (const input of inputs.filter(input => input.type === 'password')) {
    input.dataset.emptyHint = input.placeholder;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ghost-button';
    button.hidden = true;
    input.after(button);
    clearButtons.set(input, button);
    button.onclick = () => {
      if (!active || busy || !scope || !isCurrent(scope) || !saved?.configured?.[input.name]) return;
      if (cleared.has(input.name)) cleared.delete(input.name);
      else cleared.add(input.name);
      resetSecret(input, button);
      if (!input.readOnly) input.focus();
      status.textContent = '';
      updateSaveControls();
    };
  }

  function handleFieldEdit(event) {
    const input = event.target;
    if (!saved || busy) return;
    if (input.name === 'intake_channel') {
      for (const name of ['room_id', 'sender_id']) {
        form.elements[name].value = input.value === saved.fields.intake_channel ? saved.fields[name] || '' : '';
      }
    }
    if (input.name === 'intake_channel' || input.name === 'fs_transport' || input.name.endsWith('wake_mode')) updateIntakeFields();
    status.textContent = '';
    updateSaveControls();
  }

  form.oninput = handleFieldEdit;
  form.onchange = handleFieldEdit;
  for (const button of form.querySelectorAll('[data-copy-callback]')) {
    button.onclick = async () => {
      const input = document.getElementById(button.dataset.copyCallback);
      try {
        await copyShareLink(input);
        flashButtonConfirmation(button, { doneLabel: '已复制 ✓', holdMs: 1500 });
        options.onNotify?.('回调地址已复制', false);
      } catch {
        options.onNotify?.('请选中回调地址后手动复制', true);
      }
    };
  }

  const isCurrent = original => scope === original && original.isCurrent();
  const endpoint = context => `/api/v1/projects/${context.projectID}/api-settings`;

  function showPending() {
    form.hidden = !active || (!saved && denied);
    form.toggleAttribute('data-awaiting-settings', !saved && !denied);
    status.textContent = saved || !active ? '' : '正在读取设置…';
  }

  async function load(original, preparing = false) {
    const startedVisit = visit;
    setBusy(true);
    showPending();
    try {
      const data = await api(endpoint(original), {cache: 'no-store'});
      if (!isCurrent(original)) return;
      applyResponse(data);
      // A click can consume the read just completed by pointer or keyboard focus.
      if (preparing && !active && visit === startedVisit) preparedUntil = performance.now() + 2000;
      status.textContent = '';
    } catch (error) {
      if (!isCurrent(original)) return;
      denied = error.status === 403 || error.status === 401;
      clearSaved();
      status.textContent = error.message || '读取 API 设置失败';
    } finally {
      if (isCurrent(original)) setBusy(false);
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    const original = scope;
    if (!active || !original || !isCurrent(original) || !saved || busy || save.disabled) return;
    const submittedVisit = visit;
    const body = changes();
    setBusy(true);
    try {
      const data = await api(endpoint(original), {method: 'PATCH', body});
      if (!isCurrent(original)) return;
      applyResponse(data);
      if (active && submittedVisit === visit) {
        status.textContent = '已保存';
        const saveBtn = form.querySelector('button[type="submit"]');
        if (saveBtn) flashButtonConfirmation(saveBtn, { doneLabel: '已保存 ✓', holdMs: 1550 });
        options.onNotify?.('API 设置已保存', false);
        options.onSaved?.(original.projectID, data);
      }
    } catch (error) {
      if (!isCurrent(original)) return;
      const message = error.message || '保存失败，请重试';
      if (error.status === 403 || error.status === 401) { denied = true; clearSaved(); }
      if (active && submittedVisit === visit) {
        status.textContent = message;
        options.onNotify?.(message, true);
      } else if (active) {
        // A revisit during a failed write still needs a fresh read after the write settles.
        await load(original);
      }
    } finally {
      if (isCurrent(original)) setBusy(false);
    }
  };

  function clearStaleScope() {
    if (scope && !scope.isCurrent()) {
      scope = null;
      active = false;
      denied = false;
      preparedUntil = 0;
      clearSaved();
      setBusy(false);
      status.textContent = '';
    }
  }

  function prepare() {
    clearStaleScope();
    if (active || busy || performance.now() < preparedUntil) return;
    const next = currentContext(true);
    if (!next) return;
    scope ||= next;
    void load(scope, true);
  }
  options.tab?.addEventListener('pointerenter', prepare);
  options.tab?.addEventListener('focus', prepare);

  return async function sync() {
    clearStaleScope();
    const next = currentContext();
    if (active === Boolean(next)) return;
    active = Boolean(next);
    visit++;
    if (!active) {
      // Discard unsaved edits, including entered secrets, just as on a cold visit.
      if (saved && hasDraft()) showSaved(saved);
      form.hidden = true;
      preparedUntil = 0;
      status.textContent = '';
      return;
    }
    scope ||= next;
    const prepared = saved && performance.now() < preparedUntil;
    preparedUntil = 0;
    if (busy) {
      showPending();
    } else if (!prepared) {
      await load(scope);
    } else {
      form.hidden = false;
      status.textContent = '';
    }
  };
}
