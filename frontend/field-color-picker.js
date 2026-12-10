const palette = [
  ['blue','蓝色'], ['teal','青色'], ['green','绿色'], ['lime','黄绿色'], ['orange','橙色'], ['yellow','黄色'],
  ['indigo','靛蓝'], ['purple','紫色'], ['pink','粉色'], ['red','红色'], ['gray','灰色'], ['white','白色'],
];

export function createFieldColorPicker(ownerDocument, colors) {
  const view = ownerDocument.defaultView;
  let panel = null, anchor = null;
  const consume = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  const outside = event => panel && !panel.contains(event.target) && !anchor?.contains(event.target);
  const pointerdown = event => { if (outside(event)) consume(event); };
  const click = event => { if (outside(event)) { consume(event); close(); } };
  const keydown = event => {
    if (!panel) return;
    if (event.key === 'Escape') { consume(event); close(); return; }
    const buttons = [...panel.children];
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    const delta = {ArrowRight:1, ArrowLeft:-1, ArrowDown:6, ArrowUp:-6, Tab:event.shiftKey?-1:1}[event.key];
    if (delta !== undefined) { consume(event); buttons[(index+delta+buttons.length)%buttons.length].focus(); }
  };
  const dismiss = () => close(false);
  const scroll = event => { if (panel && !panel.contains(event.target)) dismiss(); };

  function close(restoreFocus = true) {
    if (!panel) return;
    panel.remove(); panel = null;
    const previous = anchor; anchor = null;
    previous?.setAttribute('aria-expanded','false');
    ownerDocument.removeEventListener('pointerdown',pointerdown,true);
    ownerDocument.removeEventListener('click',click,true);
    ownerDocument.removeEventListener('keydown',keydown,true);
    ownerDocument.removeEventListener('scroll',scroll,true);
    view.removeEventListener('resize',dismiss);
    if (restoreFocus && previous?.isConnected) previous.focus();
  }

  function open(trigger, selected, onSelect) {
    if (anchor === trigger) { close(); return; }
    close(false); anchor = trigger;
    panel = ownerDocument.createElement('div');
    panel.className = 'field-color-popover';
    panel.setAttribute('role','menu');
    panel.setAttribute('aria-label','选择字段颜色');
    trigger.setAttribute('aria-expanded','true');
    for (const [token,name] of palette) {
      const button = ownerDocument.createElement('button');
      button.type = 'button'; button.className = 'field-color-swatch';
      button.setAttribute('role','menuitemradio');
      button.setAttribute('aria-label',name);
      button.setAttribute('aria-checked',String(token===selected));
      button.style.backgroundColor = colors[token];
      button.style.color = token==='white' || token==='yellow' ? '#334155' : '#fff';
      button.textContent = token===selected ? '✓' : '';
      button.addEventListener('click',event => { consume(event); close(); onSelect(token); });
      panel.append(button);
    }
    ownerDocument.body.append(panel);
    const bounds = trigger.getBoundingClientRect();
    const width = Math.min(280, view.innerWidth-16), height = 100;
    panel.style.width = `${width}px`;
    panel.style.left = `${Math.max(8,Math.min(bounds.left-12,view.innerWidth-width-8))}px`;
    panel.style.top = `${Math.max(8,Math.min(bounds.top>=height+16 ? bounds.top-height-8 : bounds.bottom+8,view.innerHeight-height-8))}px`;
    ownerDocument.addEventListener('pointerdown',pointerdown,true);
    ownerDocument.addEventListener('click',click,true);
    ownerDocument.addEventListener('keydown',keydown,true);
    ownerDocument.addEventListener('scroll',scroll,true);
    view.addEventListener('resize',dismiss);
    (panel.children[palette.findIndex(([token])=>token===selected)] || panel.children[0]).focus();
  }
  return {open,close};
}
