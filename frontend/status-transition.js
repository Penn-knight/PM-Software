function escapeMentionHTML(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function extractStatusMentionToken(text, caret) {
  const source = String(text ?? '');
  const end = Number.isInteger(caret) ? Math.max(0, Math.min(caret, source.length)) : source.length;
  const before = source.slice(0, end);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && /[A-Za-z0-9._-]/.test(before[at - 1])) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query)) return null;
  return { start: at, end, query };
}

export function filterStatusMentionMembers(members = [], query = '') {
  const list = Array.isArray(members) ? members.filter(member => member && (member.name || member.username)) : [];
  const keyword = String(query ?? '').trim().toLocaleLowerCase();
  if (!keyword) return list;
  return list.filter(member => `${member.name || ''} ${member.username || ''}`.toLocaleLowerCase().includes(keyword));
}

export function applyStatusMentionSelection(text, token, member) {
  const source = String(text ?? '');
  const handle = String(member?.name || member?.username || '').trim();
  if (!token || !handle) return { value: source, caret: token?.end ?? source.length };
  const prefix = source.slice(0, token.start);
  const suffix = source.slice(token.end);
  const hasTrailingSpace = /^\s/.test(suffix);
  const inserted = `@${handle}${hasTrailingSpace ? '' : ' '}`;
  const value = `${prefix}${inserted}${suffix}`;
  const caret = prefix.length + inserted.length + (hasTrailingSpace ? 1 : 0);
  return { value, caret };
}

let refreshOpenTransition;

export function refreshStatusTransitionPermissions() {
  refreshOpenTransition?.();
}

export function openStatusTransition({anchor, options, current, members, assignee, readPermissions, assigneePicker, renderAssignee, save, postComment}) {
  const panel = document.createElement('dialog');
  panel.className = 'status-transition';
  const badge = anchor.querySelector('.task-status-badge, .status-pill, .bug-field-badge');
  if (badge?.offsetHeight) panel.style.setProperty('--transition-tag-height', badge.offsetHeight + 'px');
  panel.setAttribute('aria-label', '更改状态');
  panel.innerHTML = `<form>
    <fieldset class="transition-states"><legend class="sr-only">状态</legend></fieldset>
    <div class="transition-fields">
      <label class="global-assignee-field">负责人<button type="button" name="assignee" class="transition-owner" aria-label="负责人" aria-haspopup="listbox" aria-expanded="false"></button></label>
      <label>评论<textarea name="comment" rows="4" placeholder="添加评论（选填，输入 @ 提及项目成员）"></textarea></label>
      <p role="alert" hidden></p>
      <footer><button type="button" class="ghost-button" data-cancel>取消</button><button type="submit" class="primary-button">更新状态</button></footer>
    </div></form>`;
  const form = panel.querySelector('form');
  const states = form.querySelector('fieldset');
  const owner = form.elements.assignee;
  const comment = form.elements.comment;
  const error = form.querySelector('[role="alert"]');
  const confirm = form.querySelector('[type="submit"]');
  for (const option of options) {
    const label = document.createElement('label');
    const tag = document.createElement('span');
    tag.className = 'transition-tag';
    tag.textContent = option.label;
    tag.dataset.value = option.value;
    if (option.semantic) tag.dataset.statusSemantic = option.semantic;
    if (option.tone) tag.classList.add('status-' + option.tone);
    if (option.color) {
      tag.style.setProperty('--field-color', option.color);
      tag.style.backgroundColor = option.color;
    } else if (option.tone) {
      tag.classList.add('task-status-badge');
    } else {
      tag.classList.add('status-pill');
    }
    const check = document.createElement('span');
    check.className = 'task-status-menu-check transition-check';
    check.setAttribute('aria-hidden', 'true');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'status';
    input.value = option.value;
    input.checked = option.value === current;
    input.disabled = Boolean(option.disabled) && !input.checked;
    label.append(input, tag, check);
    states.append(label);
  }
  function setOwner(id) {
    owner.value = String(id);
    owner.innerHTML = renderAssignee(members.find(member => member.id === id), '未分配');
  }
  setOwner(assignee);

  // @Mention floating project member picker for the comment textarea
  const mentionMenu = document.createElement('div');
  mentionMenu.className = 'transition-mention-menu';
  mentionMenu.setAttribute('role', 'listbox');
  mentionMenu.setAttribute('aria-label', '提及项目成员');
  mentionMenu.hidden = true;
  panel.append(mentionMenu);

  let mentionState = null; // { token, items, activeIndex }

  function closeMentionMenu() {
    mentionMenu.hidden = true;
    mentionMenu.replaceChildren();
    mentionState = null;
  }

  function positionMentionMenu() {
    if (mentionMenu.hidden || !comment.isConnected) return;
    const rect = comment.getBoundingClientRect();
    const width = Math.max(210, Math.min(280, Math.round(rect.width)));
    mentionMenu.style.width = `${width}px`;
    const menuHeight = mentionMenu.offsetHeight || 200;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const openBelow = spaceBelow >= Math.min(menuHeight, 140) || rect.top < menuHeight + 12;
    const top = openBelow
      ? Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8)
      : Math.max(8, rect.top - menuHeight - 4);
    mentionMenu.dataset.anchorEdge = openBelow ? 'top' : 'bottom';
    mentionMenu.style.left = `${left}px`;
    mentionMenu.style.top = `${Math.max(8, top)}px`;
  }

  function selectMention(member) {
    if (!mentionState || !member) return;
    const next = applyStatusMentionSelection(comment.value, mentionState.token, member);
    comment.value = next.value;
    comment.focus({ preventScroll: true });
    comment.setSelectionRange(next.caret, next.caret);
    closeMentionMenu();
  }

  function renderMentionOptions() {
    if (!mentionState) return;
    mentionMenu.replaceChildren();
    if (!mentionState.items.length) {
      const empty = document.createElement('div');
      empty.className = 'transition-mention-empty';
      empty.textContent = '没有匹配的项目成员';
      mentionMenu.append(empty);
      positionMentionMenu();
      return;
    }
    mentionState.items.forEach((member, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'transition-mention-option' + (index === mentionState.activeIndex ? ' is-active' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(index === mentionState.activeIndex));
      btn.dataset.mentionUserId = String(member.id || '');
      const displayName = String(member.name || member.username || '未命名用户');
      const identity = typeof renderAssignee === 'function'
        ? renderAssignee(member, displayName)
        : `<span class="global-assignee-trigger__name">${escapeMentionHTML(displayName)}</span>`;
      btn.innerHTML = `<span class="transition-mention-identity">${identity}</span>`;
      btn.addEventListener('mousedown', event => {
        event.preventDefault();
        selectMention(member);
      });
      btn.addEventListener('mouseenter', () => {
        if (!mentionState || mentionState.activeIndex === index) return;
        mentionState.activeIndex = index;
        updateMentionActiveItem();
      });
      mentionMenu.append(btn);
    });
    positionMentionMenu();
  }

  function updateMentionActiveItem() {
    if (!mentionState) return;
    const buttons = mentionMenu.querySelectorAll('.transition-mention-option');
    buttons.forEach((btn, idx) => {
      const active = idx === mentionState.activeIndex;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
      if (active) btn.scrollIntoView?.({ block: 'nearest' });
    });
  }

  function syncMentionMenu() {
    if (saving || comment.disabled) {
      closeMentionMenu();
      return;
    }
    if (comment.selectionStart !== comment.selectionEnd) {
      closeMentionMenu();
      return;
    }
    const token = extractStatusMentionToken(comment.value, comment.selectionStart);
    if (!token) {
      closeMentionMenu();
      return;
    }
    const items = filterStatusMentionMembers(members, token.query);
    const prevMember = mentionState?.items?.[mentionState.activeIndex];
    const nextIndex = prevMember ? Math.max(0, items.findIndex(item => item.id === prevMember.id)) : 0;
    mentionState = { token, items, activeIndex: nextIndex };
    mentionMenu.hidden = false;
    renderMentionOptions();
  }

  comment.addEventListener('input', syncMentionMenu);
  comment.addEventListener('click', syncMentionMenu);
  comment.addEventListener('compositionend', syncMentionMenu);
  comment.addEventListener('keyup', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') {
      syncMentionMenu();
    }
  });
  comment.addEventListener('keydown', event => {
    if (mentionMenu.hidden || !mentionState) return;
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown') {
      if (!mentionState.items.length) return;
      event.preventDefault();
      mentionState.activeIndex = (mentionState.activeIndex + 1) % mentionState.items.length;
      updateMentionActiveItem();
    } else if (event.key === 'ArrowUp') {
      if (!mentionState.items.length) return;
      event.preventDefault();
      mentionState.activeIndex = (mentionState.activeIndex - 1 + mentionState.items.length) % mentionState.items.length;
      updateMentionActiveItem();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      if (!mentionState.items.length) return;
      event.preventDefault();
      selectMention(mentionState.items[mentionState.activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMentionMenu();
    }
  });
  comment.addEventListener('blur', () => {
    setTimeout(() => {
      if (!mentionMenu.hidden && document.activeElement !== comment && !mentionMenu.contains(document.activeElement)) {
        closeMentionMenu();
      }
    }, 0);
  });

  const pickerOpen = () => owner.getAttribute('aria-expanded') === 'true';
  // A picker or a queued save created before a revocation stays invalid after re-grant.
  let assignmentRevision = 0;
  function assignmentGuard() {
    const revision = assignmentRevision;
    return () => {
      const {editable, canAssign} = readPermissions();
      return revision === assignmentRevision && editable && canAssign;
    };
  }
  owner.onclick = () => {
    if (!syncPermissions() || owner.disabled) return;
    closeMentionMenu();
    if (pickerOpen()) return assigneePicker.close({restoreFocus:true});
    const isCurrent = assignmentGuard();
    assigneePicker.open({
      trigger: owner, portalHost: panel, selectedID: Number(owner.value), candidates: members,
      onSelect(id) {
        if (!pickerOpen() || owner.disabled || !isCurrent()) return false;
        setOwner(id);
        return true;
      },
    });
  };
  const cancel = form.querySelector('[data-cancel]');
  let saving = false;
  let fieldsSaved = false;
  function syncPermissions() {
    const {editable, canAssign} = readPermissions();
    states.disabled = saving || fieldsSaved || !editable;
    owner.disabled = states.disabled || !canAssign;
    if (!editable || !canAssign) {
      assignmentRevision++;
      if (pickerOpen()) assigneePicker.close({restoreFocus: false});
      if (!fieldsSaved && Number(owner.value) !== assignee) setOwner(assignee);
    }
    comment.disabled = confirm.disabled = saving || !editable;
    cancel.disabled = saving;
    if (!editable) {
      closeMentionMenu();
      error.textContent = '编辑权限已收回，当前无法更新状态';
      error.dataset.permission = 'true';
      error.hidden = false;
    } else if (error.dataset.permission) {
      error.hidden = true;
      delete error.dataset.permission;
    }
    return editable;
  }
  refreshOpenTransition = syncPermissions;
  syncPermissions();
  let anchorRect = anchor.getBoundingClientRect();
  function position() {
    if (anchor.isConnected) anchorRect = anchor.getBoundingClientRect();
    const {width, height} = panel.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - width - 8)) + 'px';
    const top = anchorRect.bottom + 6 + height <= window.innerHeight - 8
      ? anchorRect.bottom + 6 : anchorRect.top - height - 6;
    panel.style.top = Math.max(8, Math.min(top, window.innerHeight - height - 8)) + 'px';
    positionMentionMenu();
  }
  cancel.onclick = () => panel.close();
  panel.addEventListener('pointerdown', event => {
    if (!mentionMenu.hidden && !mentionMenu.contains(event.target) && event.target !== comment) {
      closeMentionMenu();
    }
  });
  panel.onclick = event => {
    if (event.target !== panel || saving) return;
    const bounds = panel.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX >= bounds.right ||
      event.clientY < bounds.top || event.clientY >= bounds.bottom) form.requestSubmit();
  };
  panel.oncancel = event => { if (saving) event.preventDefault(); };
  panel.onkeydown = event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    if (!mentionMenu.hidden) {
      event.preventDefault();
      closeMentionMenu();
      return;
    }
    if (pickerOpen()) {
      event.preventDefault();
      assigneePicker.close({restoreFocus:true});
    }
  };
  panel.onclose = () => {
    if (refreshOpenTransition === syncPermissions) refreshOpenTransition = null;
    closeMentionMenu();
    if (pickerOpen()) assigneePicker.close();
    window.removeEventListener('resize', position);
    panel.remove();
    if (anchor.isConnected) anchor.focus({preventScroll:true});
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (saving || !syncPermissions()) return;
    closeMentionMenu();
    const selected = form.querySelector('[name="status"]:checked')?.value ?? current;
    const payload = {};
    if (selected !== current) payload.status = selected;
    if (!owner.disabled && Number(owner.value) !== assignee) payload.assignee_id = Number(owner.value);
    saving = true;
    confirm.textContent = '保存中…';
    states.disabled = owner.disabled = comment.disabled = confirm.disabled = cancel.disabled = true;
    error.hidden = true;
    try {
      const hasComment = Boolean(comment.value.trim());
      if (!fieldsSaved && Object.keys(payload).length) {
        const saved = await save(payload, assignmentGuard(), { hasComment });
        fieldsSaved = saved !== false;
      }
      if (hasComment) await postComment(comment.value.trim());
      panel.close();
    } catch (cause) {
      const message = cause.message === 'invalid state transition' ? '当前状态不允许此流转，请选择其他状态。' : cause.message;
      error.textContent = (fieldsSaved ? '字段已保存，评论未提交。' : '') + (message || '保存失败，请重试');
      error.hidden = false;
      position();
    } finally {
      saving = false;
      confirm.textContent = '更新状态';
      syncPermissions();
    }
  };
  document.body.append(panel);
  panel.showModal();
  position();
  window.addEventListener('resize', position);
}
