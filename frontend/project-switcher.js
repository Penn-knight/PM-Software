export function isProjectParticipant(project, userID) {
  return Number(project.owner_id) === Number(userID)
    || !!project.members?.some(member => Number(member.user_id) === Number(userID));
}

export function mountProjectSwitcher({ trigger, getProjects, getCurrentID, getUserID, getImageSource = project => project?.image_data || '', onOpen, onSelect, onError }) {
  const label = trigger.querySelector('.rail-brand-name');
  const avatar = document.createElement('span');
  avatar.className = 'project-switcher-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  trigger.querySelector('.rail-brand-mark').replaceWith(avatar);
  const renderAvatar = (container, project) => {
    container.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5.5h6l1.7 2H19v11H5z" /><path d="M8 11h8M8 14h6" /></svg>';
    const source = getImageSource(project);
    if (source) {
      const image = document.createElement('img');
      image.alt = '';
      image.src = source;
      image.addEventListener('error', () => image.remove(), { once: true });
      container.append(image);
    }
  };
  const menu = document.createElement('div');
  menu.id = 'globalProjectMenu';
  menu.className = 'global-project-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', '切换项目');
  menu.hidden = true;
  document.body.append(menu);
  trigger.setAttribute('aria-controls', menu.id);
  let busy = false;
  let menuSignature = '';
  const projects = () => getProjects().filter(project => isProjectParticipant(project, getUserID()));
  const close = (focus = false) => {
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (focus) trigger.focus();
  };
  const render = () => {
    const current = getProjects().find(project => Number(project.id) === Number(getCurrentID()));
    label.textContent = current?.name || '选择项目';
    renderAvatar(avatar, current);
    trigger.title = current ? `切换项目：${current.name}` : '选择加入的项目';
    trigger.setAttribute('aria-label', trigger.title);
    trigger.disabled = busy;
    // Background directory/thumbnail updates must not dismiss an open menu.
    if (!menu.hidden) open();
  };
  const open = (focus = false) => {
    if (busy) return;
    if (menu.hidden) onOpen?.();
    const items = projects();
    const signature = JSON.stringify(items.map(project => [project.id, project.name, getImageSource(project), Number(project.id) === Number(getCurrentID())]));
    const focusedID = menu.contains(document.activeElement) ? document.activeElement.dataset.switchProject : null;
    const scrollTop = menu.scrollTop;
    if (signature !== menuSignature || !menu.children.length) {
      menuSignature = signature;
      menu.replaceChildren();
      for (const project of items) {
        const option = document.createElement('button');
        const selected = Number(project.id) === Number(getCurrentID());
        option.type = 'button';
        option.dataset.switchProject = String(project.id);
        option.setAttribute('role', 'menuitemradio');
        option.setAttribute('aria-checked', String(selected));
        option.title = project.name;
        const name = document.createElement('span');
        name.className = 'global-project-option-name';
        name.textContent = project.name;
        const optionAvatar = document.createElement('span');
        optionAvatar.className = 'project-switcher-avatar';
        optionAvatar.setAttribute('aria-hidden', 'true');
        renderAvatar(optionAvatar, project);
        option.append(optionAvatar);
        option.append(name);
        if (selected) option.insertAdjacentHTML('beforeend', '<svg class="global-project-option-check" viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8" /></svg>');
        option.addEventListener('click', async () => {
          if (busy) return;
          close(true);
          if (Number(project.id) === Number(getCurrentID())) return;
          busy = true;
          trigger.disabled = true;
          trigger.setAttribute('aria-busy', 'true');
          try { await onSelect(Number(project.id)); }
          catch (error) { onError(error); }
          finally { busy = false; trigger.removeAttribute('aria-busy'); render(); }
        });
        menu.append(option);
      }
      if (!menu.children.length) {
        const empty = document.createElement('p');
        empty.textContent = '暂无加入的项目';
        menu.append(empty);
      }
    }
    const rect = trigger.getBoundingClientRect();
    const rail = trigger.closest('.rail').getBoundingClientRect();
    const expandedWidth = parseFloat(getComputedStyle(trigger).getPropertyValue('--ui-rail-expanded')) || 220;
    const width = Math.min(Math.max(rail.width, expandedWidth) - 16, innerWidth - 16);
    menu.style.width = `${width}px`;
    menu.style.left = `${Math.max(8, Math.min(rail.left + 8, innerWidth - width - 8))}px`;
    menu.style.top = `${rect.bottom + 4}px`;
    menu.style.maxHeight = `${Math.max(80, innerHeight - rect.bottom - 20)}px`;
    menu.hidden = false;
    menu.scrollTop = scrollTop;
    trigger.setAttribute('aria-expanded', 'true');
    if (focus) (menu.querySelector('[aria-checked="true"]') || menu.querySelector('button'))?.focus();
    else if (focusedID) ([...menu.querySelectorAll('button')].find(option => option.dataset.switchProject === focusedID) || menu.querySelector('button') || trigger).focus({ preventScroll: true });
  };
  trigger.addEventListener('click', () => menu.hidden ? open() : close());
  trigger.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); open(true); }
  });
  menu.addEventListener('keydown', event => {
    const options = [...menu.querySelectorAll('button')];
    const index = options.indexOf(document.activeElement);
    let next;
    if (event.key === 'ArrowDown') next = (index + 1) % options.length;
    if (event.key === 'ArrowUp') next = (index - 1 + options.length) % options.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = options.length - 1;
    if (next !== undefined) { event.preventDefault(); options[next]?.focus(); }
  });
  document.addEventListener('pointerdown', event => {
    if (!menu.hidden && !trigger.contains(event.target) && !menu.contains(event.target)) close();
  });
  document.addEventListener('keydown', event => {
    if (!menu.hidden && event.key === 'Escape') { event.preventDefault(); close(true); }
    if (!menu.hidden && event.key === 'Tab') close();
  });
  window.addEventListener('resize', () => close());
  render();
  return { render, close, isOpen: () => !menu.hidden };
}
