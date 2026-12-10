import {commentAnchor, commentRange, commentThreads} from './document-word-comments.js?v=2';

const AVATAR_PALETTE = ['#d96be5', '#3370ff', '#00b365', '#ff8800', '#7a5af8', '#e85d75', '#00a6b4'];
export const FEISHU_COMMENT_REACTIONS = ['👍', '👌', '🙏', '💪', '👏', '❤️', '😂', '🎉'];

const SVG_ICONS = {
  collapse: '<path d="m4.5 4 4 4-4 4M9.5 4l4 4-4 4"/>',
  expand: '<path d="M2.5 3h11a1 1 0 0 1 1 1v7.2a1 1 0 0 1-1 1H7.4l-3.4 2.4v-2.4H2.5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM5 6.3h6M5 9h4"/>',
  prev: '<path d="m4.2 10 3.8-4 3.8 4"/>',
  next: '<path d="m4.2 6 3.8 4 3.8-4"/>',
  link: '<path d="M6.4 9.6 9.6 6.4M7.2 11.4l-1.5 1.5a2.4 2.4 0 1 1-3.4-3.4l1.5-1.5M8.8 4.6l1.5-1.5a2.4 2.4 0 1 1 3.4 3.4l-1.5 1.5"/>',
  resolve: '<circle cx="8" cy="8" r="6"/><path d="m5.5 8.1 1.7 1.8 3.5-3.7"/>',
  more: '<circle cx="3.5" cy="8" r="1.15" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.15" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.15" fill="currentColor" stroke="none"/>',
  thumb: '<path d="M5.5 7.2V13H3.2a1 1 0 0 1-1-1V8.2a1 1 0 0 1 1-1h2.3zm0 0 2.1-4.3a1.3 1.3 0 0 1 2.4.7V6h2.7a1.2 1.2 0 0 1 1.2 1.4l-.8 4.4a1.4 1.4 0 0 1-1.4 1.2H5.5"/>',
  reply: '<path d="M2.5 3.2h11a1 1 0 0 1 1 1v6.4a1 1 0 0 1-1 1H7.4l-3.2 2.2v-2.2H2.5a1 1 0 0 1-1-1V4.2a1 1 0 0 1 1-1zM5 6.4h6M5 8.8h3.8"/>',
  image: '<rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6"/><circle cx="5.6" cy="6" r="1.1" fill="currentColor" stroke="none"/><path d="m3 11.8 3.2-3.2 2.1 2.1 2.2-2.6 2.5 3.7"/>'
};

function makeIcon(key) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = SVG_ICONS[key] || '';
  return svg;
}

export function formatRelativeCommentTime(iso, now = Date.now()) {
  if (!iso) return '刚刚';
  const date = new Date(iso);
  const ts = date.getTime();
  if (!Number.isFinite(ts)) return '刚刚';
  const diff = Math.max(0, now - ts);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前';
  if (diff < 86_400_000) return Math.floor(diff / 3_600_000) + ' 小时前';
  const cur = new Date(now);
  const pad = n => String(n).padStart(2, '0');
  if (date.getFullYear() === cur.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
}

export function avatarInitials(name) {
  const clean = String(name || '成员').trim();
  if (!clean) return '成员';
  if (/[\u4e00-\u9fff]/.test(clean)) {
    const chars = [...clean];
    return chars.length >= 2 ? chars.slice(-2).join('') : chars[0];
  }
  return clean.slice(0, 2).toUpperCase();
}

function avatarColor(name) {
  let hash = 0;
  for (const ch of String(name || '成员')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

function makeAvatar(name, currentAuthor, currentAvatar, avatarMap = null) {
  const el = document.createElement('span');
  el.className = 'word-comment-avatar';
  el.setAttribute('aria-hidden', 'true');
  el.style.background = avatarColor(name);
  const src = (name && avatarMap?.get(name)) || (currentAvatar && name && name === currentAuthor ? currentAvatar : '');
  if (src) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = src;
    img.onerror = () => { img.remove(); el.textContent = avatarInitials(name); };
    el.append(img);
  } else {
    el.textContent = avatarInitials(name);
  }
  return el;
}

export function extractMentionToken(text, caret) {
  const str = String(text || '');
  const pos = typeof caret === 'number' ? Math.max(0, Math.min(caret, str.length)) : str.length;
  const before = str.slice(0, pos);
  const atIdx = before.lastIndexOf('@');
  if (atIdx < 0) return null;
  if (atIdx > 0 && /[A-Za-z0-9._+-]/.test(before[atIdx - 1])) return null;
  const query = before.slice(atIdx + 1);
  if (/[\s@]/.test(query) || query.length > 32) return null;
  return { start: atIdx, end: pos, query };
}

export function filterMentionMembers(members, query = '') {
  const list = Array.isArray(members) ? members : [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return list;
  const matched = list.filter(m => {
    const name = String(m.name || '').toLowerCase();
    const username = String(m.username || '').toLowerCase();
    const group = String(m.group || '').toLowerCase();
    return name.includes(q) || username.includes(q) || group.includes(q);
  });
  matched.sort((a, b) => {
    const an = String(a.name || '').toLowerCase();
    const bn = String(b.name || '').toLowerCase();
    const aPre = an.startsWith(q) ? 0 : 1;
    const bPre = bn.startsWith(q) ? 0 : 1;
    return aPre - bPre;
  });
  return matched;
}

export function splitCommentMentionSegments(text, knownNames = []) {
  const str = String(text || '');
  if (!str.includes('@')) return [{ type: 'text', value: str }];
  const names = [...new Set((knownNames || []).map(n => String(n || '').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  const escaped = names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = escaped.length
    ? new RegExp(`@(?:${escaped.join('|')})(?=[\\s\\u3000,.;:!?，。；：！？、）\\)]|$)|@[\\u4e00-\\u9fffA-Za-z0-9_.-]{1,24}(?=[\\s\\u3000,.;:!?，。；：！？、）\\)]|$)`, 'g')
    : /@[\u4e00-\u9fffA-Za-z0-9_.-]{1,24}(?=[\s\u3000,.;:!?，。；：！？、）\)]|$)/g;
  const parts = [];
  let last = 0;
  for (const m of str.matchAll(pattern)) {
    const idx = m.index ?? 0;
    if (idx > 0 && /[A-Za-z0-9._+-]/.test(str[idx - 1])) continue;
    if (idx > last) parts.push({ type: 'text', value: str.slice(last, idx) });
    parts.push({ type: 'mention', value: m[0] });
    last = idx + m[0].length;
  }
  if (last < str.length) parts.push({ type: 'text', value: str.slice(last) });
  return parts.length ? parts : [{ type: 'text', value: str }];
}

function appendFormattedCommentText(container, text, knownNames) {
  container.replaceChildren();
  for (const part of splitCommentMentionSegments(text, knownNames)) {
    if (part.type === 'mention') {
      const chip = document.createElement('span');
      chip.className = 'word-comment-mention-chip';
      chip.textContent = part.value;
      container.append(chip);
    } else {
      container.append(document.createTextNode(part.value));
    }
  }
}

function autoResizeTextarea(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.max(22, Math.min(140, ta.scrollHeight)) + 'px';
}

export function mountWordCommentsUI({
  workspace,
  scroll,
  column,
  page,
  notes,
  canWrite,
  isReading,
  author,
  authorId,
  authorAvatar,
  creatorName,
  creatorAvatar,
  loadMembers,
  getComments,
  setComments,
  newID,
  changed,
  onCopyLink,
  onRefreshDock,
  signal
}) {
  let collapsed = false;
  let activeThreadId = null;
  let hoveredThreadId = null;
  let draft = null; // {blockId, anchor, range, quote, text, privateOnly}
  let editingMsgId = null;
  let activePopover = null;
  let globalExpanded = false;
  let globalDraft = '';
  let globalMentions = [];
  let liked = false;
  let likeCount = 0;
  let layoutRaf = 0;

  // Member directory cache for @ mentions & commenter avatars
  let loadedMembers = [];
  let membersLoaded = false;
  let membersLoading = false;
  let membersPromise = null;
  const memberAvatarByName = new Map();
  if (author && authorAvatar) memberAvatarByName.set(author, authorAvatar);
  if (creatorName && creatorAvatar) memberAvatarByName.set(creatorName, creatorAvatar);

  function allCandidateMembers() {
    const byKey = new Map();
    const add = m => {
      const name = String(m?.name || '').trim();
      if (!name) return;
      const key = m.id ? 'id:' + m.id : 'name:' + name.toLowerCase();
      if (byKey.has(key)) return;
      byKey.set(key, {
        id: Number(m.id) || 0,
        name,
        username: String(m.username || '').trim(),
        avatarUrl: m.avatarUrl || memberAvatarByName.get(name) || '',
        group: String(m.group || '').trim()
      });
    };
    for (const m of loadedMembers) add(m);
    if (!loadedMembers.length) {
      if (author) add({ name: author, avatarUrl: authorAvatar });
      if (creatorName) add({ name: creatorName, avatarUrl: creatorAvatar });
      for (const c of getComments()) {
        if (c?.author) add({ name: c.author });
      }
    }
    return [...byKey.values()];
  }

  function knownMemberNames() {
    return allCandidateMembers().map(m => m.name);
  }

  function ensureMentionMembers() {
    if (!loadMembers || membersLoaded || membersPromise) return membersPromise;
    membersLoading = true;
    membersPromise = Promise.resolve()
      .then(() => loadMembers())
      .then(list => {
        if (signal?.aborted) return;
        loadedMembers = Array.isArray(list) ? list.filter(m => m && m.name) : [];
        for (const m of loadedMembers) {
          if (m.name && m.avatarUrl) memberAvatarByName.set(m.name, m.avatarUrl);
        }
        membersLoaded = true;
        membersLoading = false;
        if (mentionState && !mentionMenu.hidden) {
          refreshMentionList();
        }
      })
      .catch(() => {
        membersLoading = false;
        membersPromise = null;
        if (mentionState && !mentionMenu.hidden) refreshMentionList();
      });
    return membersPromise;
  }

  // Prefetch project members on mount so typing '@' pops open immediately in 0ms
  if (canWrite && loadMembers) void ensureMentionMembers();

  // 1. Anchored text highlight overlay inside .word-column (zero DOM pollution in .word-page!)
  const highlightLayer = document.createElement('div');
  highlightLayer.className = 'word-comment-highlights';
  highlightLayer.setAttribute('aria-hidden', 'true');
  column.append(highlightLayer);

  // 2. Collapsed margin amber count badges inside .word-column
  const badgeLayer = document.createElement('div');
  badgeLayer.className = 'word-comment-badges';
  column.append(badgeLayer);

  // 3. Collapsed top-right "展开评论" floating pill inside .word-workspace
  const expandBtn = document.createElement('button');
  expandBtn.type = 'button';
  expandBtn.className = 'word-comments-expand-pill';
  expandBtn.hidden = true;
  expandBtn.title = '展开评论';
  expandBtn.setAttribute('aria-label', '展开评论');
  expandBtn.append(makeIcon('expand'));
  expandBtn.onclick = () => {
    collapsed = false;
    render();
  };
  workspace.append(expandBtn);

  // 4. Feishu-style @ Mention Member Picker floating menu
  const mentionMenu = document.createElement('div');
  mentionMenu.className = 'word-comment-mention-menu';
  mentionMenu.hidden = true;
  mentionMenu.setAttribute('role', 'listbox');
  mentionMenu.setAttribute('aria-label', '选择提及成员');
  workspace.append(mentionMenu);
  let mentionState = null; // {ta, start, end, query, items, activeIndex, onMutated}
  const mentionDrafts = new WeakMap();

  // Keep selected identities attached to their occurrence as plain textarea text is edited.
  function syncSelected(ta) {
    const state = mentionDrafts.get(ta);
    const changeStart = state.changeStart ?? Infinity;
    delete state.changeStart;
    if (state.text === ta.value) return state.items;
    const old = state.text, value = ta.value;
    let start = 0, oldEnd = old.length, end = value.length;
    while (start < changeStart && start < oldEnd && start < end && old[start] === value[start]) start++;
    while (oldEnd > start && end > start && old[oldEnd - 1] === value[end - 1]) { oldEnd--; end--; }
    state.items = state.items.filter(item => {
      if (item.start >= oldEnd) { item.start += end - oldEnd; return true; }
      return item.start + item.name.length + 1 <= start;
    });
    state.text = value;
    return state.items;
  }

  function savedMentions(ta) {
    const trimStart = ta.value.length - ta.value.trimStart().length;
    return syncSelected(ta).filter(({name,start}) =>
      ta.value.startsWith('@' + name, start) &&
      !/[A-Za-z0-9._+-]/.test(ta.value[start - 1] || '') &&
      /^[\s,.;:!?，。；：！？、）)]|^$/.test(ta.value.slice(start + name.length + 1))
    ).map(item => ({...item, start:item.start - trimStart}));
  }

  function messageFields(ta) {
    const mentions = savedMentions(ta);
    return {text:ta.value.trim(), author:author || '成员', createdAt:new Date().toISOString(),
      ...(Number.isSafeInteger(authorId) && authorId > 0 ? {authorId} : {}),
      ...(mentions.length ? {mentions} : {})};
  }

  function closeMentionMenu() {
    mentionMenu.hidden = true;
    mentionMenu.replaceChildren();
    mentionState = null;
  }

  function positionMentionMenu(ta) {
    if (!ta?.isConnected || mentionMenu.hidden) return;
    const anchor = ta.closest('.word-comment-input-box, .word-global-composer') || ta;
    const r = anchor.getBoundingClientRect();
    const mw = mentionMenu.offsetWidth || 280;
    const mh = mentionMenu.offsetHeight || 260;
    const inSidebar = Boolean(ta.closest('.word-comments'));
    let left;
    if (inSidebar) {
      // Feishu exact placement: popover extends cleanly to the left of the sidebar card right under '@'
      left = Math.max(8, Math.min(r.left + 36 - mw, innerWidth - mw - 8));
    } else {
      left = Math.max(8, Math.min(r.left, innerWidth - mw - 8));
    }
    const below = r.bottom + 4;
    const above = r.top - mh - 4;
    const top = below + mh <= innerHeight - 8 ? below : (above >= 8 ? above : Math.max(8, innerHeight - mh - 8));
    mentionMenu.style.left = Math.round(left) + 'px';
    mentionMenu.style.top = Math.round(top) + 'px';
  }

  function syncMentionActiveRow() {
    if (!mentionState) return;
    const buttons = mentionMenu.querySelectorAll('.word-comment-mention-item');
    buttons.forEach((btn, idx) => {
      const active = idx === mentionState.activeIndex;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  function applyMention(member) {
    if (!mentionState || !member) return;
    const { ta, start, end, onMutated } = mentionState;
    const insertion = '@' + member.name + ' ';
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    mentionDrafts.get(ta).changeStart = start;
    ta.value = before + insertion + after;
    const selected = syncSelected(ta);
    if (member.id > 0) {
      const at = selected.findIndex(item => item.start === start);
      if (at !== -1) selected.splice(at, 1);
      selected.push({userId:member.id, name:member.name, start});
    }
    const nextPos = before.length + insertion.length;
    closeMentionMenu();
    ta.focus({ preventScroll: true });
    try { ta.setSelectionRange(nextPos, nextPos); } catch {}
    onMutated?.();
    autoResizeTextarea(ta);
  }

  function refreshMentionList() {
    if (!mentionState) return;
    const candidates = allCandidateMembers();
    const nameCounts = new Map();
    for (const {name} of candidates) nameCounts.set(name,(nameCounts.get(name) || 0) + 1);
    const items = filterMentionMembers(candidates, mentionState.query);
    mentionState.items = items;
    if (mentionState.activeIndex >= items.length) mentionState.activeIndex = 0;

    mentionMenu.replaceChildren();
    if (membersLoading && !items.length) {
      const empty = document.createElement('div');
      empty.className = 'word-comment-mention-empty';
      empty.textContent = '正在加载成员…';
      mentionMenu.append(empty);
    } else if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'word-comment-mention-empty';
      empty.textContent = '未找到相关人员';
      mentionMenu.append(empty);
    } else {
      items.forEach((member, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'word-comment-mention-item' + (idx === mentionState.activeIndex ? ' is-active' : '');
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(idx === mentionState.activeIndex));

        const av = document.createElement('span');
        av.className = 'word-comment-mention-avatar';
        av.setAttribute('aria-hidden', 'true');
        av.style.background = avatarColor(member.name);
        if (member.avatarUrl) {
          const img = document.createElement('img');
          img.alt = '';
          img.src = member.avatarUrl;
          img.onerror = () => { img.remove(); av.textContent = avatarInitials(member.name); };
          av.append(img);
        } else {
          av.textContent = avatarInitials(member.name);
        }

        const info = document.createElement('span');
        info.className = 'word-comment-mention-info';
        const nameSpan = document.createElement('span');
        nameSpan.className = 'word-comment-mention-name';
        nameSpan.textContent = member.name;
        info.append(nameSpan);
        const sameName = nameCounts.get(member.name) > 1;
        const detail = [sameName && member.username, member.group].filter(Boolean).join(' · ');
        if (detail) {
          const subSpan = document.createElement('span');
          subSpan.className = 'word-comment-mention-sub';
          subSpan.textContent = detail;
          info.append(subSpan);
        }

        btn.append(av, info);
        btn.onmousedown = e => e.preventDefault();
        btn.onpointerenter = () => {
          if (mentionState && mentionState.activeIndex !== idx) {
            mentionState.activeIndex = idx;
            syncMentionActiveRow();
          }
        };
        btn.onclick = e => {
          e.stopPropagation();
          applyMention(member);
        };
        mentionMenu.append(btn);
      });
    }
    mentionMenu.hidden = false;
    positionMentionMenu(mentionState.ta);
  }

  function syncMentionForTextarea(ta, onMutated) {
    const token = extractMentionToken(ta.value, ta.selectionStart);
    if (!token) {
      if (mentionState?.ta === ta) closeMentionMenu();
      return;
    }
    void ensureMentionMembers();
    const sameTa = mentionState?.ta === ta && mentionState?.start === token.start && mentionState?.query === token.query;
    mentionState = {
      ta,
      start: token.start,
      end: token.end,
      query: token.query,
      items: mentionState?.items || [],
      activeIndex: sameTa ? mentionState.activeIndex : 0,
      onMutated
    };
    refreshMentionList();
  }

  function handleMentionKeydown(ta, e) {
    if (!mentionState || mentionState.ta !== ta || mentionMenu.hidden) return false;
    if (e.key === 'ArrowDown') {
      if (!mentionState.items.length) return false;
      e.preventDefault();
      e.stopPropagation();
      mentionState.activeIndex = (mentionState.activeIndex + 1) % mentionState.items.length;
      syncMentionActiveRow();
      mentionMenu.querySelector('.word-comment-mention-item.is-active')?.scrollIntoView({ block: 'nearest' });
      return true;
    }
    if (e.key === 'ArrowUp') {
      if (!mentionState.items.length) return false;
      e.preventDefault();
      e.stopPropagation();
      mentionState.activeIndex = (mentionState.activeIndex - 1 + mentionState.items.length) % mentionState.items.length;
      syncMentionActiveRow();
      mentionMenu.querySelector('.word-comment-mention-item.is-active')?.scrollIntoView({ block: 'nearest' });
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing && mentionState.items.length) {
      e.preventDefault();
      e.stopPropagation();
      applyMention(mentionState.items[mentionState.activeIndex]);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMentionMenu();
      return true;
    }
    return false;
  }

  function bindMentionCaretEvents(ta, onMutated, mentions = []) {
    mentionDrafts.set(ta, {text:ta.value, items:mentions.map(item => ({...item}))});
    ta.addEventListener('beforeinput', event => {
      const backward = event.inputType === 'deleteContentBackward' && ta.selectionStart === ta.selectionEnd;
      mentionDrafts.get(ta).changeStart = Math.max(0,ta.selectionStart - Number(backward));
    });
    ta.addEventListener('input', () => syncSelected(ta), {capture:true});
    ta.addEventListener('click', () => syncMentionForTextarea(ta, onMutated));
    ta.addEventListener('keyup', e => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        syncMentionForTextarea(ta, onMutated);
      }
    });
  }

  // 5. Bottom global comment area (Feishu "真诚点赞，手留余香" + "输入评论")
  const globalWrap = document.createElement('section');
  globalWrap.className = 'word-global-comments';
  globalWrap.setAttribute('aria-label', '全文评论');
  column.append(globalWrap);

  // Keep hit-testing rects map: threadId -> [{left,top,right,bottom}] in viewport coords (recomputed on demand)
  let highlightEntries = [];

  function closePopover() {
    if (!activePopover) return;
    activePopover.remove();
    activePopover = null;
  }

  let statusTimer = 0;
  function showStatus(text) {
    const status = workspace.querySelector('.word-block-message');
    if (status) {
      status.textContent = text;
      status.hidden = false;
      clearTimeout(statusTimer);
      statusTimer = setTimeout(() => { if (status.isConnected) status.hidden = true; }, 3200);
    }
  }

  function inlineThreads() {
    const map = commentThreads(getComments());
    const result = [];
    for (const [root, replies] of map) {
      if (root.isGlobal || root.resolved) continue;
      result.push({root, replies});
    }
    // Sort by document visual order (top of anchor range / block)
    const blockIndex = new Map([...page.children].map((el, i) => [el.dataset.blockId, i]));
    result.sort((a, b) => {
      const ia = blockIndex.has(a.root.blockId) ? blockIndex.get(a.root.blockId) : 99999;
      const ib = blockIndex.has(b.root.blockId) ? blockIndex.get(b.root.blockId) : 99999;
      if (ia !== ib) return ia - ib;
      return (a.root.start || 0) - (b.root.start || 0);
    });
    return result;
  }

  function globalThreads() {
    const map = commentThreads(getComments());
    const result = [];
    for (const [root, replies] of map) {
      if (!root.isGlobal || root.resolved) continue;
      result.push({root, replies});
    }
    return result;
  }

  function findBlock(blockId) {
    if (!blockId) return null;
    return [...page.children].find(el => el.dataset.blockId === blockId) || null;
  }

  function rectsForThread(item) {
    const range = item.quote ? commentRange(page, item) : null;
    if (range) {
      const rects = [...range.getClientRects()].filter(r => r.width > 0.5 && r.height > 0.5);
      if (rects.length) return rects;
    }
    const block = findBlock(item.blockId);
    if (!block) return [];
    const r = block.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5 ? [r] : [];
  }

  function rectsForDraft() {
    if (!draft) return [];
    if (draft.range && page.contains(draft.range.commonAncestorContainer) && !draft.range.collapsed) {
      const rects = [...draft.range.getClientRects()].filter(r => r.width > 0.5 && r.height > 0.5);
      if (rects.length) return rects;
    }
    if (draft.anchor?.quote) {
      const r = commentRange(page, draft.anchor);
      if (r) {
        const rects = [...r.getClientRects()].filter(x => x.width > 0.5 && x.height > 0.5);
        if (rects.length) return rects;
      }
    }
    const block = findBlock(draft.blockId);
    if (!block) return [];
    const r = block.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5 ? [r] : [];
  }

  function paintHighlightsAndPositions() {
    highlightLayer.replaceChildren();
    badgeLayer.replaceChildren();
    highlightEntries = [];

    const colRect = column.getBoundingClientRect();
    const threads = inlineThreads();

    const paintRects = (id, rects, {isActive, isHovered, isDraft = false}) => {
      if (!rects.length) return;
      highlightEntries.push({id, rects, isDraft});
      for (const rect of rects) {
        const mark = document.createElement('span');
        mark.className = 'word-comment-hl' + (isActive || isDraft ? ' is-active' : '') + (isHovered ? ' is-hovered' : '');
        mark.dataset.threadId = id;
        mark.style.left = (rect.left - colRect.left) + 'px';
        mark.style.top = (rect.top - colRect.top) + 'px';
        mark.style.width = rect.width + 'px';
        mark.style.height = rect.height + 'px';
        highlightLayer.append(mark);
      }
    };

    for (const {root, replies} of threads) {
      const rects = rectsForThread(root);
      paintRects(root.id, rects, {
        isActive: activeThreadId === root.id,
        isHovered: hoveredThreadId === root.id
      });
      // Render collapsed amber margin speech-bubble badge
      if (collapsed && rects.length) {
        const badge = document.createElement('button');
        badge.type = 'button';
        badge.className = 'word-comment-margin-badge';
        badge.dataset.threadId = root.id;
        const count = 1 + replies.length;
        badge.textContent = String(count);
        badge.title = `展开评论（${count} 条）`;
        badge.setAttribute('aria-label', `展开评论（${count} 条）`);
        badge.style.top = (rects[0].top - colRect.top + 1) + 'px';
        badge.onmouseenter = () => setHovered(root.id);
        badge.onmouseleave = () => setHovered(null);
        badge.onclick = e => {
          e.stopPropagation();
          collapsed = false;
          activeThreadId = root.id;
          render();
          scrollToThreadCard(root.id);
        };
        badgeLayer.append(badge);
      }
    }

    if (draft) {
      paintRects('__draft__', rectsForDraft(), {isActive: true, isHovered: false, isDraft: true});
    }

    // Position cards vertically inside .word-comments-canvas aligned with anchored lines
    const canvas = notes.querySelector('.word-comments-canvas');
    if (!canvas || notes.hidden) return;
    const canvasRect = canvas.getBoundingClientRect();
    const cards = [...canvas.querySelectorAll(':scope > .word-comment-card')];
    let prevBottom = 0;
    for (const card of cards) {
      const id = card.dataset.threadId;
      let anchorTop = null;
      const entry = highlightEntries.find(e => e.id === id);
      if (entry?.rects?.length) {
        anchorTop = entry.rects[0].top - canvasRect.top - 4;
      } else {
        const block = findBlock(card.dataset.blockId);
        if (block) anchorTop = block.getBoundingClientRect().top - canvasRect.top - 4;
      }
      const desired = anchorTop != null ? Math.max(8, anchorTop) : Math.max(8, prevBottom);
      const top = Math.max(desired, prevBottom);
      card.style.top = top + 'px';
      const h = card.offsetHeight || 110;
      prevBottom = top + h + 12;
    }
    canvas.style.minHeight = Math.max(240, prevBottom + 48) + 'px';
  }

  function scheduleLayout() {
    cancelAnimationFrame(layoutRaf);
    layoutRaf = requestAnimationFrame(() => {
      if (page.isConnected && !signal.aborted) paintHighlightsAndPositions();
    });
  }

  function setHovered(id) {
    if (hoveredThreadId === id) return;
    hoveredThreadId = id;
    for (const hl of highlightLayer.querySelectorAll('.word-comment-hl')) {
      hl.classList.toggle('is-hovered', Boolean(id) && hl.dataset.threadId === id);
    }
    for (const card of notes.querySelectorAll('.word-comment-card')) {
      card.classList.toggle('is-hovered', Boolean(id) && card.dataset.threadId === id);
    }
  }

  function scrollToAnchor(item) {
    const range = item.quote ? commentRange(page, item) : null;
    const targetNode = range?.startContainer;
    const el = (targetNode?.nodeType === 3 ? targetNode.parentElement : targetNode) || findBlock(item.blockId);
    el?.scrollIntoView({block: 'center', behavior: 'smooth'});
  }

  function scrollToThreadCard(id) {
    requestAnimationFrame(() => {
      const card = notes.querySelector(`.word-comment-card[data-thread-id="${CSS.escape(id)}"]`);
      card?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
    });
  }

  function openAnchoredPopover(anchorBtn, className, build) {
    const wasSame = Boolean(activePopover && anchorBtn.dataset.popKey && activePopover.dataset.anchorKey === anchorBtn.dataset.popKey);
    closePopover();
    if (wasSame) return;
    const pop = document.createElement('div');
    pop.className = 'word-comment-popover ' + className;
    pop.setAttribute('role', 'menu');
    pop.dataset.anchorKey = anchorBtn.dataset.popKey || (anchorBtn.dataset.popKey = newID());
    build(pop);
    workspace.append(pop);
    activePopover = pop;
    const r = anchorBtn.getBoundingClientRect();
    const w = pop.offsetWidth || 160, h = pop.offsetHeight || 100;
    const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8));
    const top = r.bottom + h + 8 <= innerHeight ? r.bottom + 4 : Math.max(8, r.top - h - 4);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  function toggleReaction(noteId, emoji) {
    const all = getComments();
    const target = all.find(n => n.id === noteId);
    if (!target) return;
    const who = author || '成员';
    const list = Array.isArray(target.reactions) ? target.reactions.map(r => ({emoji: r.emoji, users: [...(r.users || [])]})) : [];
    let group = list.find(r => r.emoji === emoji);
    if (!group) {
      group = {emoji, users: [who]};
      list.push(group);
    } else if (group.users.includes(who)) {
      group.users = group.users.filter(u => u !== who);
    } else {
      group.users.push(who);
    }
    target.reactions = list.filter(r => r.users.length > 0);
    if (!target.reactions.length) delete target.reactions;
    render();
    changed({comment: true});
  }

  function deleteMessage(noteId) {
    const all = getComments();
    const target = all.find(n => n.id === noteId);
    if (!target) return;
    const threads = commentThreads(all);
    const replies = threads.get(target);
    if (replies && replies.length > 0) {
      // Feishu parity: deleting root when replies exist promotes the first reply to become the thread root
      const promoted = replies[0];
      delete promoted.parentId;
      promoted.blockId = target.blockId;
      if (target.quote) {
        promoted.quote = target.quote;
        promoted.start = target.start;
        promoted.end = target.end;
        promoted.endBlockId = target.endBlockId;
      }
      if (target.isGlobal) promoted.isGlobal = true;
      if (target.privateOnly) promoted.privateOnly = true;
      for (const r of replies.slice(1)) r.parentId = promoted.id;
      setComments(all.filter(n => n.id !== target.id));
      if (activeThreadId === target.id) activeThreadId = promoted.id;
    } else {
      if (target.parentId) {
        for (const reply of all) if (reply.parentId === target.id) reply.parentId = target.parentId;
      }
      setComments(all.filter(n => n.id !== target.id));
      if (activeThreadId === target.id) activeThreadId = null;
    }
    editingMsgId = null;
    closePopover();
    render();
    changed({comment: true});
  }

  function renderMessageRow(msg, {isThreadRoot, threadRootId, writable}) {
    const row = document.createElement('div');
    row.className = 'word-comment-msg';
    row.dataset.msgId = msg.id;

    const av = makeAvatar(msg.author || '成员', author, authorAvatar, memberAvatarByName);
    const body = document.createElement('div');
    body.className = 'word-comment-msg-body';

    const meta = document.createElement('div');
    meta.className = 'word-comment-msg-meta';
    const who = document.createElement('span');
    who.className = 'word-comment-author-name';
    who.textContent = msg.author || '成员';
    const time = document.createElement('time');
    time.className = 'word-comment-time';
    time.textContent = formatRelativeCommentTime(msg.createdAt);
    if (msg.createdAt) time.title = new Date(msg.createdAt).toLocaleString('zh-CN');
    meta.append(who, time);

    if (writable) {
      const micro = document.createElement('div');
      micro.className = 'word-comment-msg-actions';

      const reactBtn = document.createElement('button');
      reactBtn.type = 'button';
      reactBtn.className = 'word-comment-micro-btn';
      reactBtn.title = '添加表情回应';
      reactBtn.setAttribute('aria-label', '添加表情回应');
      reactBtn.append(makeIcon('thumb'));
      reactBtn.onclick = e => {
        e.stopPropagation();
        openAnchoredPopover(reactBtn, 'word-comment-emoji-pop', pop => {
          const cap = document.createElement('div');
          cap.className = 'word-comment-emoji-cap';
          cap.textContent = '默认表情';
          const grid = document.createElement('div');
          grid.className = 'word-comment-emoji-grid';
          for (const em of FEISHU_COMMENT_REACTIONS) {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = em;
            b.setAttribute('aria-label', '回应 ' + em);
            b.onclick = ev => {
              ev.stopPropagation();
              closePopover();
              toggleReaction(msg.id, em);
            };
            grid.append(b);
          }
          pop.append(cap, grid);
        });
      };

      const replyBtn = document.createElement('button');
      replyBtn.type = 'button';
      replyBtn.className = 'word-comment-micro-btn';
      replyBtn.title = '回复';
      replyBtn.setAttribute('aria-label', '回复');
      replyBtn.append(makeIcon('reply'));
      replyBtn.onclick = e => {
        e.stopPropagation();
        activeThreadId = threadRootId;
        render({focusReply: threadRootId, replyTo:msg.id});
      };

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'word-comment-micro-btn';
      moreBtn.title = '更多';
      moreBtn.setAttribute('aria-label', '更多操作');
      moreBtn.append(makeIcon('more'));
      moreBtn.onclick = e => {
        e.stopPropagation();
        openAnchoredPopover(moreBtn, 'word-comment-more-pop', pop => {
          const editItem = document.createElement('button');
          editItem.type = 'button';
          editItem.setAttribute('role', 'menuitem');
          editItem.textContent = '编辑';
          editItem.onclick = ev => {
            ev.stopPropagation();
            closePopover();
            editingMsgId = msg.id;
            activeThreadId = threadRootId;
            render({focusEdit: msg.id});
          };
          const delItem = document.createElement('button');
          delItem.type = 'button';
          delItem.setAttribute('role', 'menuitem');
          delItem.className = 'is-danger';
          delItem.textContent = '删除';
          delItem.setAttribute('aria-label', isThreadRoot ? '删除批注' : '删除回复');
          delItem.onclick = ev => {
            ev.stopPropagation();
            deleteMessage(msg.id);
          };
          pop.append(editItem, delItem);
        });
      };

      micro.append(reactBtn, replyBtn, moreBtn);
      meta.append(micro);
    }

    body.append(meta);

    if (editingMsgId === msg.id) {
      const box = document.createElement('div');
      box.className = 'word-comment-input-box';
      const ta = document.createElement('textarea');
      ta.className = 'word-comment-textarea';
      ta.value = msg.text;
      ta.rows = 2;
      ta.setAttribute('aria-label', '编辑评论内容');
      const onEditMutated = () => autoResizeTextarea(ta);
      ta.oninput = () => { onEditMutated(); syncMentionForTextarea(ta, onEditMutated); };
      bindMentionCaretEvents(ta, onEditMutated, msg.mentions);
      box.append(ta);

      const foot = document.createElement('div');
      foot.className = 'word-comment-composer-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'word-comment-btn-cancel';
      cancel.textContent = '取消';
      cancel.onclick = e => { e.stopPropagation(); closeMentionMenu(); editingMsgId = null; render(); };

      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'word-comment-btn-send';
      save.textContent = '保存';
      const commitEdit = () => {
        const val = ta.value.trim();
        if (!val) return;
        closeMentionMenu();
        const target = getComments().find(n => n.id === msg.id);
        if (target) {
          target.text = val;
          const mentions = savedMentions(ta);
          if (mentions.length) target.mentions = mentions;
          else delete target.mentions;
          target.updatedAt = new Date().toISOString();
        }
        editingMsgId = null;
        render();
        changed({comment: true});
      };
      save.onclick = e => { e.stopPropagation(); commitEdit(); };
      ta.onkeydown = e => {
        if (handleMentionKeydown(ta, e)) return;
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMentionMenu(); editingMsgId = null; render(); }
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commitEdit(); }
      };
      foot.append(cancel, save);
      body.append(box, foot);
    } else {
      const text = document.createElement('p');
      text.className = 'word-comment-text';
      appendFormattedCommentText(text, msg.text, knownMemberNames());
      body.append(text);

      if (Array.isArray(msg.reactions) && msg.reactions.length) {
        const rRow = document.createElement('div');
        rRow.className = 'word-comment-reactions';
        for (const r of msg.reactions) {
          if (!r.users?.length) continue;
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'word-comment-reaction-chip' + (r.users.includes(author || '成员') ? ' is-mine' : '');
          chip.textContent = `${r.emoji} ${r.users.join('、')}`;
          chip.disabled = !writable;
          chip.onclick = e => {
            e.stopPropagation();
            if (writable) toggleReaction(msg.id, r.emoji);
          };
          rRow.append(chip);
        }
        body.append(rRow);
      }
    }

    row.append(av, body);
    return row;
  }

  function renderComposerCard() {
    const card = document.createElement('article');
    card.className = 'word-comment-card is-active is-composer';
    card.dataset.threadId = '__draft__';
    card.dataset.blockId = draft.blockId || '';
    card.setAttribute('aria-label', '添加评论');

    const head = document.createElement('header');
    head.className = 'word-comment-card-head';
    const quote = document.createElement('div');
    quote.className = 'word-comment-quote';
    quote.textContent = draft.quote || '段落评论';
    quote.title = draft.quote || '';

    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'word-comment-head-more';
    more.title = '评论设置';
    more.setAttribute('aria-label', '评论设置');
    more.append(makeIcon('more'));
    more.onclick = e => {
      e.stopPropagation();
      openAnchoredPopover(more, 'word-comment-private-pop', pop => {
        const label = document.createElement('label');
        label.className = 'word-comment-private-row';
        const title = document.createElement('span');
        title.textContent = '私有评论';
        const sw = document.createElement('input');
        sw.type = 'checkbox';
        sw.checked = Boolean(draft.privateOnly);
        sw.onchange = () => { draft.privateOnly = sw.checked; };
        const desc = document.createElement('small');
        desc.textContent = '开启后，仅提及的协作者、文档所有者与管理员可见。';
        label.append(title, sw);
        pop.append(label, desc);
      });
    };
    head.append(quote, more);

    const authorRow = document.createElement('div');
    authorRow.className = 'word-comment-composer-author';
    authorRow.append(makeAvatar(author || '成员', author, authorAvatar, memberAvatarByName));
    const nameEl = document.createElement('span');
    nameEl.className = 'word-comment-author-name';
    nameEl.textContent = author || '成员';
    authorRow.append(nameEl);

    const box = document.createElement('div');
    box.className = 'word-comment-input-box';
    const ta = document.createElement('textarea');
    ta.className = 'word-comment-textarea';
    ta.placeholder = '输入评论';
    ta.setAttribute('aria-label', '批注内容');
    ta.rows = 1;
    ta.value = draft.text || '';

    const imgBtn = document.createElement('button');
    imgBtn.type = 'button';
    imgBtn.className = 'word-comment-img-btn';
    imgBtn.title = '插入图片说明';
    imgBtn.setAttribute('aria-label', '插入图片');
    imgBtn.append(makeIcon('image'));
    imgBtn.onclick = e => {
      e.stopPropagation();
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/png,image/jpeg,image/gif,image/webp';
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return;
        const prefix = ta.value && !ta.value.endsWith(' ') ? ' ' : '';
        ta.value += prefix + `[图片: ${file.name}]`;
        draft.text = ta.value;
        syncFoot();
        autoResizeTextarea(ta);
        ta.focus();
      };
      input.click();
    };
    box.append(ta, imgBtn);

    const foot = document.createElement('div');
    foot.className = 'word-comment-composer-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'word-comment-btn-cancel';
    cancel.textContent = '取消';
    cancel.onclick = e => {
      e.stopPropagation();
      draft = null;
      closePopover();
      render();
    };
    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'word-comment-btn-send';
    send.textContent = '发送';

    const syncFoot = () => {
      const hasText = Boolean(ta.value.trim());
      foot.hidden = !hasText;
      send.disabled = !hasText;
      scheduleLayout();
    };
    const submitDraft = () => {
      const value = ta.value.trim();
      if (!value || !page.isConnected) return;
      const id = newID();
      const entry = {
        id,
        blockId: draft.blockId || '',
        ...(draft.anchor || {}),
        ...messageFields(ta)
      };
      if (draft.privateOnly) entry.privateOnly = true;
      getComments().push(entry);
      draft = null;
      activeThreadId = id;
      closePopover();
      render();
      changed({comment: true});
    };

    send.onclick = e => { e.stopPropagation(); submitDraft(); };
    const onDraftMutated = () => {
      draft.text = ta.value;
      draft.mentions = syncSelected(ta);
      autoResizeTextarea(ta);
      syncFoot();
    };
    ta.oninput = () => {
      onDraftMutated();
      syncMentionForTextarea(ta, onDraftMutated);
    };
    bindMentionCaretEvents(ta, onDraftMutated, draft.mentions);
    ta.onkeydown = e => {
      if (handleMentionKeydown(ta, e)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        draft = null;
        closeMentionMenu();
        closePopover();
        render();
      } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submitDraft();
      }
    };

    foot.append(cancel, send);
    syncFoot();
    card.append(head, authorRow, box, foot);
    return card;
  }

  function renderThreadCard(thread, index, allThreads, replyTo) {
    const {root, replies} = thread;
    const isActive = activeThreadId === root.id;
    const isHovered = hoveredThreadId === root.id;
    const writable = Boolean(canWrite);

    const card = document.createElement('article');
    card.className = 'word-comment-card' + (isActive ? ' is-active' : '') + (isHovered ? ' is-hovered' : '');
    card.dataset.threadId = root.id;
    card.dataset.blockId = root.blockId || '';

    card.onmouseenter = () => setHovered(root.id);
    card.onmouseleave = () => setHovered(null);
    card.onclick = e => {
      e.stopPropagation();
      if (activeThreadId !== root.id) {
        activeThreadId = root.id;
        render();
      }
    };

    // Card header: | quote  +  right pill [v ^ | link check]
    const head = document.createElement('header');
    head.className = 'word-comment-card-head';
    const quoteBtn = document.createElement('button');
    quoteBtn.type = 'button';
    quoteBtn.className = 'word-comment-quote';
    const blockText = findBlock(root.blockId)?.textContent?.trim()?.slice(0, 48) || '';
    quoteBtn.textContent = root.quote || blockText || '段落评论';
    quoteBtn.title = root.quote || blockText || '定位到正文';
    quoteBtn.onclick = e => {
      e.stopPropagation();
      activeThreadId = root.id;
      scrollToAnchor(root);
      render();
    };

    const toolsPill = document.createElement('div');
    toolsPill.className = 'word-comment-card-tools';

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'word-comment-pill-btn';
    nextBtn.title = '下一条评论';
    nextBtn.setAttribute('aria-label', '下一条评论');
    nextBtn.disabled = allThreads.length <= 1;
    nextBtn.append(makeIcon('next'));
    nextBtn.onclick = e => {
      e.stopPropagation();
      const target = allThreads[(index + 1) % allThreads.length];
      if (!target) return;
      activeThreadId = target.root.id;
      scrollToAnchor(target.root);
      render();
      scrollToThreadCard(target.root.id);
    };

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'word-comment-pill-btn';
    prevBtn.title = '上一条评论';
    prevBtn.setAttribute('aria-label', '上一条评论');
    prevBtn.disabled = allThreads.length <= 1;
    prevBtn.append(makeIcon('prev'));
    prevBtn.onclick = e => {
      e.stopPropagation();
      const target = allThreads[(index - 1 + allThreads.length) % allThreads.length];
      if (!target) return;
      activeThreadId = target.root.id;
      scrollToAnchor(target.root);
      render();
      scrollToThreadCard(target.root.id);
    };

    const sep = document.createElement('span');
    sep.className = 'word-comment-pill-sep';
    sep.setAttribute('aria-hidden', 'true');

    const linkBtn = document.createElement('button');
    linkBtn.type = 'button';
    linkBtn.className = 'word-comment-pill-btn';
    linkBtn.title = '复制链接';
    linkBtn.setAttribute('aria-label', '复制链接');
    linkBtn.append(makeIcon('link'));
    linkBtn.onclick = e => {
      e.stopPropagation();
      const block = findBlock(root.blockId);
      if (onCopyLink && block) {
        void Promise.resolve(onCopyLink(block, root.id)).then(() => showStatus('已复制评论链接')).catch(() => {});
      } else {
        try { navigator.clipboard?.writeText(location.href); showStatus('已复制评论链接'); } catch {}
      }
    };

    const resolveBtn = document.createElement('button');
    resolveBtn.type = 'button';
    resolveBtn.className = 'word-comment-pill-btn';
    resolveBtn.title = '解决并隐藏';
    resolveBtn.setAttribute('aria-label', '解决并隐藏');
    resolveBtn.disabled = !writable;
    resolveBtn.append(makeIcon('resolve'));
    resolveBtn.onclick = e => {
      e.stopPropagation();
      if (!writable) return;
      root.resolved = true;
      if (activeThreadId === root.id) activeThreadId = null;
      closePopover();
      render();
      changed({comment: true});
      showStatus('已解决此评论，可在“历史评论”中重新打开');
    };

    toolsPill.append(nextBtn, prevBtn, sep, linkBtn, resolveBtn);
    head.append(quoteBtn, toolsPill);
    card.append(head);

    // Messages (root + replies)
    const msgList = document.createElement('div');
    msgList.className = 'word-comment-messages';
    msgList.append(renderMessageRow(root, {isThreadRoot: true, threadRootId: root.id, writable}));
    for (const rep of replies) {
      msgList.append(renderMessageRow(rep, {isThreadRoot: false, threadRootId: root.id, writable}));
    }
    card.append(msgList);

    // Footer: hover-only "回复..." prompt when inactive; full blue reply input when active!
    if (writable) {
      if (isActive) {
        const replyWrap = document.createElement('div');
        replyWrap.className = 'word-comment-reply-wrap';

        const box = document.createElement('div');
        box.className = 'word-comment-input-box';
        const ta = document.createElement('textarea');
        ta.className = 'word-comment-textarea';
        ta.placeholder = '回复';
        ta.setAttribute('aria-label', '回复内容');
        ta.rows = 1;

        const imgBtn = document.createElement('button');
        imgBtn.type = 'button';
        imgBtn.className = 'word-comment-img-btn';
        imgBtn.title = '插入图片说明';
        imgBtn.setAttribute('aria-label', '插入图片');
        imgBtn.append(makeIcon('image'));
        imgBtn.onclick = e => {
          e.stopPropagation();
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = 'image/png,image/jpeg,image/gif,image/webp';
          input.onchange = () => {
            const file = input.files?.[0];
            if (!file) return;
            ta.value += (ta.value && !ta.value.endsWith(' ') ? ' ' : '') + `[图片: ${file.name}]`;
            syncReplyFoot();
            autoResizeTextarea(ta);
            ta.focus();
          };
          input.click();
        };
        box.append(ta, imgBtn);

        const foot = document.createElement('div');
        foot.className = 'word-comment-composer-actions';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'word-comment-btn-cancel';
        cancel.textContent = '取消';
        cancel.onclick = e => {
          e.stopPropagation();
          ta.value = '';
          activeThreadId = null;
          render();
        };
        const submitBtn = document.createElement('button');
        submitBtn.type = 'button';
        submitBtn.className = 'word-comment-btn-send';
        submitBtn.textContent = '回复';

        const syncReplyFoot = () => {
          const hasText = Boolean(ta.value.trim());
          foot.hidden = !hasText;
          submitBtn.disabled = !hasText;
          scheduleLayout();
        };
        const commitReply = () => {
          const val = ta.value.trim();
          if (!val || !page.isConnected) return;
          getComments().push({
            id: newID(),
            parentId: replyTo || root.id,
            blockId: root.blockId,
            ...messageFields(ta)
          });
          render({focusReply: root.id});
          changed({comment: true});
        };
        submitBtn.onclick = e => { e.stopPropagation(); commitReply(); };
        const onReplyMutated = () => { autoResizeTextarea(ta); syncReplyFoot(); };
        ta.oninput = () => { onReplyMutated(); syncMentionForTextarea(ta, onReplyMutated); };
        bindMentionCaretEvents(ta, onReplyMutated);
        ta.onkeydown = e => {
          if (handleMentionKeydown(ta, e)) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMentionMenu(); activeThreadId = null; render(); }
          else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commitReply(); }
        };
        foot.append(cancel, submitBtn);
        syncReplyFoot();
        replyWrap.append(box, foot);
        card.append(replyWrap);
      } else {
        const promptBtn = document.createElement('button');
        promptBtn.type = 'button';
        promptBtn.className = 'word-comment-reply-hint';
        promptBtn.textContent = '回复...';
        promptBtn.onclick = e => {
          e.stopPropagation();
          activeThreadId = root.id;
          render({focusReply: root.id});
        };
        card.append(promptBtn);
      }
    }

    return card;
  }

  function renderGlobalArea(replyTo) {
    globalWrap.replaceChildren();
    const gThreads = globalThreads();
    const writable = Boolean(canWrite);
    if (!writable && !gThreads.length) {
      globalWrap.hidden = true;
      return;
    }
    globalWrap.hidden = false;

    // Centered circular Like button + "真诚点赞，手留余香"
    const likeSection = document.createElement('div');
    likeSection.className = 'word-global-like-section';
    const likeBtn = document.createElement('button');
    likeBtn.type = 'button';
    likeBtn.className = 'word-global-like-btn' + (liked ? ' is-liked' : '');
    likeBtn.setAttribute('aria-pressed', String(liked));
    likeBtn.title = liked ? '取消点赞' : '点赞文档';
    likeBtn.append(makeIcon('thumb'));
    if (likeCount > 0) {
      const cnt = document.createElement('span');
      cnt.className = 'word-global-like-count';
      cnt.textContent = String(likeCount);
      likeBtn.append(cnt);
    }
    likeBtn.onclick = () => {
      liked = !liked;
      likeCount = Math.max(0, likeCount + (liked ? 1 : -1));
      renderGlobalArea();
    };
    const likeDivider = document.createElement('div');
    likeDivider.className = 'word-global-like-caption';
    likeDivider.innerHTML = '<span>真诚点赞，手留余香</span>';
    likeSection.append(likeBtn, likeDivider);
    globalWrap.append(likeSection);

    // Existing global comments
    if (gThreads.length) {
      const list = document.createElement('div');
      list.className = 'word-global-list';
      for (const {root, replies} of gThreads) {
        const item = document.createElement('article');
        item.className = 'word-global-card';
        const msgs = document.createElement('div');
        msgs.className = 'word-comment-messages';
        msgs.append(renderMessageRow(root, {isThreadRoot: true, threadRootId: root.id, writable}));
        for (const rep of replies) {
          msgs.append(renderMessageRow(rep, {isThreadRoot: false, threadRootId: root.id, writable}));
        }
        item.append(msgs);
        if (writable && activeThreadId === root.id) {
          const replyWrap = document.createElement('div');
          replyWrap.className = 'word-comment-reply-wrap';
          const box = document.createElement('div');
          box.className = 'word-comment-input-box';
          const ta = document.createElement('textarea');
          ta.className = 'word-comment-textarea';
          ta.placeholder = '回复';
          ta.rows = 1;
          const foot = document.createElement('div');
          foot.className = 'word-comment-composer-actions';
          const cancel = document.createElement('button');
          cancel.type = 'button'; cancel.className = 'word-comment-btn-cancel'; cancel.textContent = '取消';
          cancel.onclick = () => { activeThreadId = null; render(); };
          const send = document.createElement('button');
          send.type = 'button'; send.className = 'word-comment-btn-send'; send.textContent = '回复';
          const commit = () => {
            const val = ta.value.trim();
            if (!val) return;
            getComments().push({id: newID(), parentId: replyTo || root.id, blockId: '', isGlobal: true, ...messageFields(ta)});
            render({focusReply: root.id});
            changed({comment: true});
          };
          send.onclick = commit;
          const onGlobalReplyMutated = () => { autoResizeTextarea(ta); send.disabled = !ta.value.trim(); };
          ta.oninput = () => { onGlobalReplyMutated(); syncMentionForTextarea(ta, onGlobalReplyMutated); };
          bindMentionCaretEvents(ta, onGlobalReplyMutated);
          ta.onkeydown = e => {
            if (handleMentionKeydown(ta, e)) return;
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commit(); }
          };
          send.disabled = true;
          box.append(ta);
          foot.append(cancel, send);
          replyWrap.append(box, foot);
          item.append(replyWrap);
        }
        list.append(item);
      }
      globalWrap.append(list);
    }

    // Bottom "输入评论" composer
    if (writable) {
      const boxWrap = document.createElement('div');
      boxWrap.className = 'word-global-composer' + (globalExpanded ? ' is-expanded' : '');
      const ta = document.createElement('textarea');
      ta.className = 'word-global-textarea';
      ta.placeholder = '输入评论';
      ta.setAttribute('aria-label', '全文评论内容');
      ta.rows = 1;
      ta.value = globalDraft;
      ta.onfocus = () => {
        if (!globalExpanded) {
          globalExpanded = true;
          boxWrap.classList.add('is-expanded');
          foot.hidden = !ta.value.trim();
        }
      };

      const foot = document.createElement('div');
      foot.className = 'word-comment-composer-actions';
      foot.hidden = !globalDraft.trim();
      const cancel = document.createElement('button');
      cancel.type = 'button'; cancel.className = 'word-comment-btn-cancel'; cancel.textContent = '取消';
      cancel.onclick = () => {
        globalDraft = '';
        globalExpanded = false;
        renderGlobalArea();
      };
      const send = document.createElement('button');
      send.type = 'button'; send.className = 'word-comment-btn-send'; send.textContent = '发送';
      send.disabled = !globalDraft.trim();

      const submitGlobal = () => {
        const val = ta.value.trim();
        if (!val || !page.isConnected) return;
        getComments().push({
          id: newID(),
          blockId: '',
          isGlobal: true,
          ...messageFields(ta)
        });
        globalDraft = '';
        globalExpanded = false;
        render();
        changed({comment: true});
      };
      send.onclick = submitGlobal;
      const onGlobalMutated = () => {
        globalDraft = ta.value;
        globalMentions = syncSelected(ta);
        autoResizeTextarea(ta);
        foot.hidden = !ta.value.trim();
        send.disabled = !ta.value.trim();
      };
      ta.oninput = () => {
        onGlobalMutated();
        syncMentionForTextarea(ta, onGlobalMutated);
      };
      bindMentionCaretEvents(ta, onGlobalMutated, globalDraft ? globalMentions : []);
      ta.onkeydown = e => {
        if (handleMentionKeydown(ta, e)) return;
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submitGlobal(); }
        if (e.key === 'Escape') { closeMentionMenu(); globalDraft = ''; globalExpanded = false; ta.blur(); renderGlobalArea(); }
      };

      const bar = document.createElement('div');
      bar.className = 'word-global-input-row';
      const imgBtn = document.createElement('button');
      imgBtn.type = 'button'; imgBtn.className = 'word-comment-img-btn'; imgBtn.title = '插入图片说明';
      imgBtn.setAttribute('aria-label', '插入图片');
      imgBtn.append(makeIcon('image'));
      imgBtn.onclick = () => {
        const input = document.createElement('input');
        input.type = 'file'; input.accept = 'image/png,image/jpeg,image/gif,image/webp';
        input.onchange = () => {
          const f = input.files?.[0]; if (!f) return;
          ta.value += (ta.value ? ' ' : '') + `[图片: ${f.name}]`;
          globalDraft = ta.value; globalExpanded = true;
          boxWrap.classList.add('is-expanded');
          foot.hidden = false; send.disabled = false;
          autoResizeTextarea(ta); ta.focus();
        };
        input.click();
      };
      bar.append(ta, imgBtn);
      foot.append(cancel, send);
      boxWrap.append(bar, foot);
      globalWrap.append(boxWrap);
    }
  }

  function render({focusComposer = false, focusReply = null, focusEdit = null, replyTo = null} = {}) {
    closePopover();
    closeMentionMenu();
    if (collapsed) activeThreadId = null;
    const threads = inlineThreads();
    const totalCount = threads.length + (draft ? 1 : 0);
    const shouldShowSidebar = totalCount > 0 && !collapsed;

    notes.hidden = !shouldShowSidebar;
    scroll.classList.toggle('has-word-comments', shouldShowSidebar);
    expandBtn.hidden = !(collapsed && threads.length > 0);
    notes.replaceChildren();

    if (shouldShowSidebar) {
      const header = document.createElement('header');
      header.className = 'word-comments-header';
      const title = document.createElement('h3');
      title.textContent = `评论（${totalCount}）`;
      const collapseBtn = document.createElement('button');
      collapseBtn.type = 'button';
      collapseBtn.className = 'word-comments-collapse-btn';
      collapseBtn.title = '收起评论';
      collapseBtn.setAttribute('aria-label', '收起评论');
      collapseBtn.append(makeIcon('collapse'));
      collapseBtn.onclick = () => {
        if (draft && !draft.text?.trim()) draft = null;
        activeThreadId = null;
        collapsed = true;
        render();
      };
      header.append(title, collapseBtn);

      const canvas = document.createElement('div');
      canvas.className = 'word-comments-canvas';

      // Build ordered card entries (existing threads + draft composer sorted by document position)
      const blockOrder = new Map([...page.children].map((el, i) => [el.dataset.blockId, i]));
      const posOf = (blockId, start) => [blockOrder.has(blockId) ? blockOrder.get(blockId) : 99999, start || 0];
      const items = threads.map((t, i) => ({type: 'thread', thread: t, index: i, pos: posOf(t.root.blockId, t.root.start)}));
      if (draft) items.push({type: 'draft', pos: posOf(draft.blockId, draft.anchor?.start)});
      items.sort((a, b) => (a.pos[0] - b.pos[0]) || (a.pos[1] - b.pos[1]));

      for (const entry of items) {
        if (entry.type === 'draft') canvas.append(renderComposerCard());
        else canvas.append(renderThreadCard(entry.thread, entry.index, threads, replyTo));
      }
      notes.append(header, canvas);
    }

    renderGlobalArea(replyTo);
    paintHighlightsAndPositions();
    onRefreshDock?.();

    if (focusComposer) {
      requestAnimationFrame(() => {
        const ta = notes.querySelector('.word-comment-card.is-composer textarea');
        ta?.focus({preventScroll: true});
        notes.querySelector('.word-comment-card.is-composer')?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
      });
    } else if (focusReply) {
      requestAnimationFrame(() => {
        const card = notes.querySelector(`.word-comment-card[data-thread-id="${CSS.escape(focusReply)}"]`) ||
          globalWrap.querySelector(`.word-global-card textarea`);
        const ta = card?.tagName === 'TEXTAREA' ? card : card?.querySelector('.word-comment-reply-wrap textarea');
        ta?.focus({preventScroll: true});
      });
    } else if (focusEdit) {
      requestAnimationFrame(() => {
        const ta = workspace.querySelector(`.word-comment-msg[data-msg-id="${CSS.escape(focusEdit)}"] textarea`);
        if (ta) { ta.focus({preventScroll: true}); ta.setSelectionRange(ta.value.length, ta.value.length); autoResizeTextarea(ta); }
      });
    }
  }

  function openComposer(block, range) {
    if (!canWrite || !block) return;
    page.dispatchEvent(new Event('word-selection-close'));
    const blockId = block.dataset.blockId || '';
    const anchor = commentAnchor(page, range);
    const quote = anchor?.quote || block.textContent?.trim()?.slice(0, 60) || '';
    collapsed = false;
    activeThreadId = null;
    editingMsgId = null;
    draft = {
      blockId,
      anchor: anchor || null,
      range: range && !range.collapsed ? range.cloneRange() : null,
      quote,
      text: '',
      privateOnly: false
    };
    render({focusComposer: true});
  }

  function toggleSidebar() {
    const threads = inlineThreads();
    if (threads.length > 0 || draft) {
      collapsed = !collapsed;
      if (collapsed) activeThreadId = null;
      render();
      return;
    }
    const ta = globalWrap.querySelector('.word-global-textarea');
    if (ta) {
      ta.scrollIntoView({block: 'center', behavior: 'smooth'});
      ta.focus({preventScroll: true});
    }
  }

  function reopenComment(rootId) {
    const target = getComments().find(n => n.id === rootId);
    if (!target || !target.resolved) return false;
    delete target.resolved;
    collapsed = false;
    activeThreadId = target.id;
    render();
    changed({comment: true});
    scrollToAnchor(target);
    scrollToThreadCard(target.id);
    return true;
  }

  // Hit-test clicks & hovers on anchored text highlights inside .word-page
  function hitThreadAt(clientX, clientY) {
    for (const entry of highlightEntries) {
      if (entry.isDraft) continue;
      for (const r of entry.rects) {
        if (clientX >= r.left - 1 && clientX <= r.right + 1 && clientY >= r.top - 2 && clientY <= r.bottom + 4) {
          return entry.id;
        }
      }
    }
    return null;
  }

  page.addEventListener('pointermove', e => {
    if (!highlightEntries.length) return;
    const hit = hitThreadAt(e.clientX, e.clientY);
    if (hit !== hoveredThreadId) setHovered(hit);
  }, {signal});

  page.addEventListener('click', e => {
    const s = getSelection();
    if (s && !s.isCollapsed) return;
    const hit = hitThreadAt(e.clientX, e.clientY);
    if (!hit) return;
    collapsed = false;
    activeThreadId = hit;
    render();
    scrollToThreadCard(hit);
  }, {signal});

  // Dismiss empty draft or deactivate card when clicking outside comments & highlights
  document.addEventListener('pointerdown', e => {
    if (activePopover && !activePopover.contains(e.target) && !e.target.closest('.word-comment-micro-btn,.word-comment-head-more')) {
      closePopover();
    }
    if (!mentionMenu.hidden && !mentionMenu.contains(e.target) && e.target !== mentionState?.ta) {
      closeMentionMenu();
    }
    if (notes.contains(e.target) || globalWrap.contains(e.target) || expandBtn.contains(e.target) || badgeLayer.contains(e.target) || activePopover?.contains(e.target) || mentionMenu.contains(e.target)) {
      return;
    }
    if (e.target.closest?.('.word-selection-tools,.word-block-menu')) return;
    if (hitThreadAt(e.clientX, e.clientY)) return;
    let dirty = false;
    if (draft && !draft.text?.trim()) { draft = null; dirty = true; }
    if (activeThreadId && !editingMsgId) { activeThreadId = null; dirty = true; }
    if (dirty) render();
  }, {signal});

  scroll.addEventListener('scroll', () => {
    if (mentionState && !mentionMenu.hidden) positionMentionMenu(mentionState.ta);
  }, {passive: true, signal});

  const resizeObs = new ResizeObserver(scheduleLayout);
  resizeObs.observe(page);
  resizeObs.observe(scroll);
  window.addEventListener('resize', () => {
    scheduleLayout();
    if (mentionState && !mentionMenu.hidden) positionMentionMenu(mentionState.ta);
  }, {signal});

  signal.addEventListener('abort', () => {
    clearTimeout(statusTimer);
    cancelAnimationFrame(layoutRaf);
    resizeObs.disconnect();
    closePopover();
    closeMentionMenu();
    highlightLayer.remove();
    badgeLayer.remove();
    expandBtn.remove();
    mentionMenu.remove();
    globalWrap.remove();
  }, {once: true});

  return {
    render,
    scheduleLayout,
    openComposer,
    toggleSidebar,
    reopenComment,
    openCount: () => inlineThreads().length + globalThreads().length
  };
}
