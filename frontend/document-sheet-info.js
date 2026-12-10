function newID() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bits = crypto.getRandomValues(new Uint8Array(16));
  bits[6] = (bits[6] & 15) | 64;
  bits[8] = (bits[8] & 63) | 128;
  const hex = Array.from(bits, value => value.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

function visitorID(documentID) {
  const key = 'sheet-visitor-' + documentID;
  try {
    const saved = localStorage.getItem(key);
    if (saved && /^[a-f0-9-]{36}$/.test(saved)) return saved;
    const id = newID();
    localStorage.setItem(key, id);
    return id;
  } catch { return newID(); }
}

function commentCount(workbook) {
  if (Array.isArray(workbook?.comments)) return workbook.comments.length;
  let count = 0;
  for (const sheet of Object.values(workbook?.sheets || {})) {
    for (const cell of Object.values(sheet.cells || {})) {
      for (const note of cell.c || []) count += 1 + (note.replies?.length || 0);
    }
  }
  return count;
}

function formatSize(size) {
  if (!Number.isFinite(size)) return '—';
  if (size < 1024) return size + ' B';
  const unit = size < 1048576 ? 1024 : 1048576;
  return Number((size / unit).toFixed(2)) + (unit === 1024 ? ' KB' : ' MB');
}

const dateText = raw => raw && Number.isFinite(Date.parse(raw)) ? new Date(raw).toLocaleString('zh-CN',{hour12:false}) : '—';

export function createSheetInformation({dialog, header, request, path, signal, guest, metadata, creatorName, workbook}) {
  const openID = newID();
  let recorded, timer, avatarBar, panel;
  async function refreshAvatars() {
    if (guest || signal.aborted || document.hidden) return;
    try {
      const result = await request(path + '/visitors', {method:'PUT',body:{open_id:openID},signal});
      if (signal.aborted) return;
      const visitors = result.visitors || [];
      if (!visitors.length) { avatarBar?.remove(); avatarBar = null; return; }
      if (!avatarBar) {
        avatarBar = document.createElement('span');
        avatarBar.className = 'sheet-visitor-avatars';
        avatarBar.setAttribute('aria-label','正在访问的协作者');
        header.querySelector('[data-office-share]').before(avatarBar);
      }
      avatarBar.replaceChildren();
      for (const visitor of visitors) {
        const avatar = document.createElement('span');
        avatar.textContent = [...visitor.name][0] || '';
        avatar.title = visitor.name;
        if (visitor.avatar) {
          const url = new URL(visitor.avatar,location.origin);
          if (['https:','http:'].includes(url.protocol)) {
            const image = document.createElement('img');
            image.alt = visitor.name;
            image.src = url.href;
            image.addEventListener('error',()=>image.remove());
            avatar.append(image);
          }
        }
        avatarBar.append(avatar);
      }
    } catch { /* Presence can be retried on the next refresh. */ }
  }
  function visit() {
    if (!recorded && !signal.aborted) {
      const body = {open_id:openID};
      if (guest) body.visitor = visitorID(metadata().id);
      recorded = request(path + '/visits',{method:'POST',body,signal}).catch(()=>{recorded = null;});
      if (!timer && !guest) {
        void recorded.then(refreshAvatars);
        timer = setInterval(refreshAvatars,60000);
      }
    }
    return recorded;
  }
  signal.addEventListener('abort',()=>{
    clearInterval(timer);panel?.close();
    if(timer)void request(path+'/visitors',{method:'DELETE',body:{open_id:openID}}).catch(()=>{});
  },{once:true});

  async function open() {
    if (signal.aborted || panel) return;
    const node = document.createElement('dialog');
    panel = node;
    node.className = 'sheet-info-dialog';
    node.dataset.fileInfo = '';
    node.setAttribute('aria-label','文档信息');
    node.innerHTML = '<header><h2>文档信息</h2><button type="button" aria-label="关闭">×</button></header><div role="tablist" aria-label="文档信息"><button type="button" role="tab" id="sheetInfoData" aria-controls="sheetInfoContent">信息与数据</button><button type="button" role="tab" id="sheetInfoPrivacy" aria-controls="sheetInfoContent">隐私设置</button></div><section id="sheetInfoContent" role="tabpanel"></section><p role="status"></p>';
    const [close,dataTab,privacyTab] = node.querySelectorAll('button');
    privacyTab.hidden = Boolean(guest);
    const content = node.querySelector('[role=tabpanel]'), status = node.querySelector('[role=status]');
    const local = metadata();
    const comments = commentCount(workbook());
    let data = {}, privacy = null, selected = dataTab;
    const saving = new Set();
    function select(tab) {
      selected = tab;
      for (const button of [dataTab,privacyTab]) {
        button.setAttribute('aria-selected',String(button === tab));
        button.tabIndex = button === tab ? 0 : -1;
      }
      content.setAttribute('aria-labelledby',tab.id);
      content.replaceChildren();
      if (tab === privacyTab) renderPrivacy(); else renderStats();
    }
    function section(title) {
      const section = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = title;
      section.append(heading); content.append(section);
      return section;
    }
    function details(title,entries,metrics=false) {
      const list = document.createElement('dl');
      if(metrics)list.className='sheet-info-metrics';
      for (const [label,value,newCount] of entries) {
        const card=document.createElement('div');
        const key = document.createElement('dt'), val = document.createElement('dd');
        key.textContent = label;
        val.textContent = value ?? '—';
        if (newCount !== undefined) {
          const extra = document.createElement('small');
          extra.textContent = '今日新增 ' + newCount;
          val.append(extra);
        }
        card.append(key,val);list.append(card);
      }
      section(title).append(list);
    }
    function renderStats() {
      const stats = data.visits || {};
      const owner = data.owner || creatorName;
      const entries = [];
      if (!guest) entries.push(['所有者',owner],['创建者',owner]);
      entries.push(['创建时间',dateText(data.created_at || local.created_at)],['最近修改',dateText(stats.updated_at || local.updated_at || local.created_at)]);
      details('概览',entries);
      details('文档统计',[['大小',formatSize(data.file_size ?? local.file_size)]]);
      details('互动统计',[['访问人数',stats.people,stats.new_people],['访问次数',stats.visits,stats.today_visits],['评论总数',comments]],true);
    }
    function renderPrivacy() {
      const group = section('权限与隐私');
      for (const [key,name,description] of [
        ['record_visits','展示访问记录','关闭后，你访问他人文档，及他人访问你的文档均不会被记录'],
        ['show_avatar','展示访问头像','关闭后，你访问他人文档时，协作者栏将不展示你的头像']
      ]) {
        const row = document.createElement('div');
        row.className = 'sheet-info-setting';
        const text = document.createElement('div'), label = document.createElement('strong'), hint = document.createElement('p');
        label.textContent = name;hint.id = 'sheet-info-' + key; hint.textContent = description;
        text.append(label,hint);
        const toggle = document.createElement('button');
        toggle.type = 'button'; toggle.setAttribute('role','switch'); toggle.setAttribute('aria-label',name);
        toggle.setAttribute('aria-describedby',hint.id);
        toggle.disabled = !privacy || saving.has(key);
        toggle.setAttribute('aria-checked',String(privacy?.[key] === true));
        toggle.onclick = async () => {
          saving.add(key); toggle.disabled = true; status.textContent = '';
          try {
            const saved = await request(path+'/visit-privacy',{method:'PATCH',body:{[key]:!privacy[key]},signal});
            privacy[key] = saved[key];
            if (key==='show_avatar') void refreshAvatars();
            if (panel === node && selected === privacyTab) {
              const current = node.querySelector('[aria-describedby="'+hint.id+'"]');
              current?.setAttribute('aria-checked',String(privacy[key]));
            }
          } catch (error) { if (panel === node) status.textContent = error.message || '隐私设置保存失败'; }
          finally {
            saving.delete(key);
            const current = node.querySelector('[aria-describedby="'+hint.id+'"]');
            if(current)current.disabled=false;
          }
        };
        row.append(text,toggle);group.append(row);
      }
    }
    close.onclick = ()=>node.close();
    dataTab.onclick = ()=>select(dataTab);privacyTab.onclick = ()=>select(privacyTab);
    node.querySelector('[role=tablist]').onkeydown = event => {
      if (!guest && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) {
        event.preventDefault();
        const target = event.key==='Home' ? dataTab : event.key==='End' ? privacyTab : selected===dataTab ? privacyTab : dataTab;
        select(target);target.focus();
      }
    };
    node.addEventListener('cancel',e=>e.stopPropagation());
    node.addEventListener('close',()=>{
      node.remove();panel=null;if (!signal.aborted) header.querySelector('[data-office-more]')?.focus();
    },{once:true});
    dialog.append(node);select(dataTab);node.showModal();close.focus();
    try {
      await visit();
      if (panel!==node || signal.aborted) return;
      data = await request(path+'/info',{cache:'no-store',signal});
      if (panel!==node || signal.aborted) return;
      privacy = data.privacy;
      select(selected);
    } catch(error) {if(panel===node && !signal.aborted) status.textContent=error.message||'文档信息读取失败';}
  }
  return {visit,open};
}
