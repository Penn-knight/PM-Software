const roleHierarchy = ['reader', 'editor', 'manager'];
export const collaboratorMenuRoles = [
  { role: 'manager', label: '可管理', description: '可以编辑、分享内容和修改权限设置' },
  { role: 'editor', label: '可编辑' },
  { role: 'reader', label: '可阅读' },
];
export const collaboratorRoleNames = { reader: '可阅读', editor: '可编辑', manager: '可管理' };
const projectRoleNames = { owner: '项目负责人', product: '产品/需求', developer: '开发', tester: '测试', observer: '观察者' };

export function effectiveCollaboratorRole(member) {
  if (member.is_owner) return 'manager';
  const direct = member.invited ? member.role || (member.can_edit ? 'editor' : 'reader') : '';
  return roleHierarchy[Math.max(0, roleHierarchy.indexOf(direct), roleHierarchy.indexOf(member.inherited_role))];
}

export function computeCollaboratorMenuPosition(anchorRect, menuSize, viewport) {
  const margin = 8;
  const gap = 6;
  const width = Math.max(0, Number(menuSize?.width) || 0);
  const height = Math.max(0, Number(menuSize?.height) || 0);
  const vw = Math.max(0, Number(viewport?.width) || 0);
  const vh = Math.max(0, Number(viewport?.height) || 0);
  const idealLeft = anchorRect.right - width;
  const left = Math.max(margin, Math.min(idealLeft, vw - width - margin));
  const below = anchorRect.bottom + gap;
  const above = anchorRect.top - height - gap;
  const top = below + height <= vh - margin
    ? below
    : (above >= margin ? above : Math.max(margin, vh - height - margin));
  return { left: Math.round(left), top: Math.round(top) };
}

function textSpan(className, text) {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = text;
  return element;
}

export function createCollaboratorChevronIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'share-member-role-chevron');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3.75 6.25L8 10.5L12.25 6.25');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.6');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

export function createCollaboratorCheckIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'share-member-menu-check-icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '15');
  svg.setAttribute('height', '15');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3.25 8.25L6.5 11.5L12.75 4.75');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

export function populateRoleMenuSection({ container, currentRole, minRole = '', idPrefix = 'share-role', onSelect }) {
  const inheritedIndex = roleHierarchy.indexOf(minRole);
  const roleGroup = document.createElement('div');
  roleGroup.className = 'share-member-menu-section share-member-menu-section--roles';

  for (const itemSpec of collaboratorMenuRoles) {
    const item = document.createElement('button');
    item.type = 'button';
    item.tabIndex = -1;
    item.className = 'share-member-menu-item share-member-menu-item--role';
    item.dataset.role = itemSpec.role;
    item.setAttribute('role', 'menuitemradio');
    const isSelected = itemSpec.role === currentRole;
    item.setAttribute('aria-checked', String(isSelected));
    const isBelowInherited = roleHierarchy.indexOf(itemSpec.role) < inheritedIndex;
    item.disabled = isBelowInherited;
    if (isBelowInherited) {
      item.title = '权限继承自父级文件夹，不可低于继承权限';
    }

    const textWrap = document.createElement('span');
    textWrap.className = 'share-member-menu-text';
    const titleId = `${idPrefix}-title-${itemSpec.role}`;
    const title = textSpan('share-member-menu-title', itemSpec.label);
    title.id = titleId;
    textWrap.append(title);
    item.setAttribute('aria-labelledby', titleId);

    if (itemSpec.description) {
      const descId = `${idPrefix}-desc-${itemSpec.role}`;
      const desc = textSpan('share-member-menu-desc', itemSpec.description);
      desc.id = descId;
      textWrap.append(desc);
      item.setAttribute('aria-describedby', descId);
    }

    const check = document.createElement('span');
    check.className = 'share-member-menu-check';
    check.setAttribute('aria-hidden', 'true');
    if (isSelected) check.append(createCollaboratorCheckIcon());

    item.append(textWrap, check);
    item.onclick = (event) => {
      event.stopPropagation();
      onSelect(itemSpec.role);
    };
    roleGroup.append(item);
  }
  container.append(roleGroup);
}

export function mountCollaboratorList({ dialog, memberName, memberAvatar, change, transferOwner, signal }) {
  const list = dialog.querySelector('[data-list]');
  const add = dialog.querySelector('[data-add-members]');
  const menu = document.createElement('div');
  menu.className = 'share-member-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  dialog.append(menu);
  let anchor = null;

  function dismiss(restoreFocus = false) {
    if (!anchor) {
      menu.hidden = true;
      return false;
    }
    const previousAnchor = anchor;
    anchor = null;
    menu.hidden = true;
    previousAnchor.setAttribute('aria-expanded', 'false');
    if (restoreFocus && previousAnchor.isConnected) {
      previousAnchor.focus({ preventScroll: true });
    }
    return true;
  }

  function placeMenu() {
    if (!anchor || menu.hidden) return;
    const rect = anchor.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) {
      dismiss(true);
      return;
    }
    const pos = computeCollaboratorMenuPosition(
      rect,
      { width: menu.offsetWidth, height: menu.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    menu.style.left = `${pos.left}px`;
    menu.style.top = `${pos.top}px`;
  }

  function open(button, member, _mayGrantDelete, canTransferOwner) {
    if (button === anchor) return dismiss(true);
    dismiss();
    anchor = button;
    button.setAttribute('aria-expanded', 'true');
    menu.replaceChildren();
    menu.setAttribute('aria-label', `${memberName(member)}的权限`);

    const current = effectiveCollaboratorRole(member);
    populateRoleMenuSection({
      container: menu,
      currentRole: current,
      minRole: member.inherited_role,
      idPrefix: 'share-member-role',
      onSelect: (role) => {
        dismiss(true);
        if (role !== current) {
          void change(member, role, !!member.can_delete);
        }
      },
    });

    const actions = [];
    if (canTransferOwner && typeof transferOwner === 'function' && !member.is_owner) {
      actions.push({
        label: '设为所有者',
        action: 'transfer-owner',
        danger: false,
        onSelect: () => void transferOwner(member),
      });
    }
    if (member.invited) {
      actions.push({
        label: '移除',
        action: 'remove',
        danger: true,
        onSelect: () => void change(member, 'remove', false),
      });
    }

    if (actions.length > 0) {
      const divider = document.createElement('div');
      divider.className = 'share-member-menu-divider';
      divider.setAttribute('role', 'separator');
      menu.append(divider);

      const actionGroup = document.createElement('div');
      actionGroup.className = 'share-member-menu-section share-member-menu-section--actions';
      for (const act of actions) {
        const item = document.createElement('button');
        item.type = 'button';
        item.tabIndex = -1;
        item.className = `share-member-menu-item share-member-menu-item--action${act.danger ? ' is-danger' : ''}`;
        item.dataset.action = act.action;
        item.setAttribute('role', 'menuitem');
        item.textContent = act.label;
        item.onclick = (event) => {
          event.stopPropagation();
          dismiss(true);
          act.onSelect();
        };
        actionGroup.append(item);
      }
      menu.append(actionGroup);
    }

    menu.hidden = false;
    placeMenu();
    if (anchor) {
      const target = menu.querySelector('[role=menuitemradio][aria-checked=true]:enabled')
        || menu.querySelector('button:enabled');
      target?.focus({ preventScroll: true });
    }
  }

  menu.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });

  menu.onkeydown = (event) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      dismiss(true);
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const options = Array.from(menu.querySelectorAll('button:enabled'));
    if (!options.length) return;
    const index = options.indexOf(document.activeElement);
    const next = { Home: 0, End: options.length - 1, ArrowDown: index + 1, ArrowUp: index - 1 }[event.key];
    options[(next + options.length) % options.length].focus();
  };

  dialog.addEventListener('pointerdown', (event) => {
    if (anchor && !anchor.contains(event.target) && !menu.contains(event.target)) {
      dismiss();
      if (event.target === dialog) {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
    }
  });
  list.addEventListener('scroll', placeMenu);
  window.addEventListener('resize', () => dismiss(true), { signal });

  function render(members, mayGrantDelete, pending, canTransferOwner = false) {
    const focused = (anchor || document.activeElement)?.closest('.share-member-row')?.dataset.memberId;
    dismiss();
    const rows = members.map((member) => {
      const row = document.createElement('div');
      row.className = 'share-member-row';
      row.dataset.memberId = member.id;
      const info = document.createElement('div');
      info.className = 'share-member-info';
      const name = document.createElement('span');
      name.className = 'share-member-name';
      const label = document.createElement('span');
      label.textContent = memberName(member);
      name.append(label);
      if (member.is_owner) name.append(textSpan('share-owner-badge', '所有者'));
      info.append(name);
      if (member.project_role) info.append(textSpan('share-member-group', projectRoleNames[member.project_role] || member.project_role));
      if (!member.is_owner && (member.inherited_role || member.inherited_can_delete)) {
        info.append(textSpan('share-member-source', '继承自父级文件夹'));
      }
      const editable = member.can_invite && !member.is_owner;
      const role = document.createElement(editable ? 'button' : 'span');
      role.className = 'share-member-role';
      const roleLabel = collaboratorRoleNames[effectiveCollaboratorRole(member)];
      if (editable) {
        role.type = 'button';
        role.append(textSpan('share-member-role-label', roleLabel), createCollaboratorChevronIcon());
        role.setAttribute('aria-label', `${memberName(member)}的权限，${roleLabel}`);
        role.setAttribute('aria-haspopup', 'menu');
        role.setAttribute('aria-expanded', 'false');
        role.setAttribute('aria-disabled', String(pending.has(member.id)));
        role.onclick = (event) => {
          event.stopPropagation();
          if (!pending.has(member.id)) open(role, member, mayGrantDelete, canTransferOwner);
        };
      } else {
        role.textContent = roleLabel;
      }
      row.append(memberAvatar(member), info, role);
      return row;
    });
    list.replaceChildren(...rows);
    if (focused) {
      const previous = rows.find((row) => row.dataset.memberId === focused);
      (previous?.querySelector('button') || add).focus({ preventScroll: true });
    }
  }
  return { render, dismiss };
}
