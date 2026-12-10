export function renderFieldOptionRows({container, values, metadata, onMove, colorPicker, colors, colorValue, deleteIcon, canRemove = true}) {
  container.replaceChildren();
  let draggedIndex = null;
  values.forEach((option, index) => {
    const row = document.createElement("div");
    row.className = "task-custom-field-option-row";

    const dragHandle = document.createElement("span");
    dragHandle.className = "task-custom-field-option-drag";
    dragHandle.draggable = true;
    dragHandle.tabIndex = 0;
    dragHandle.setAttribute('role', 'button');
    dragHandle.setAttribute('aria-label', '拖动排序选项 ' + (index + 1));
    dragHandle.addEventListener('dragstart', event => {
      draggedIndex = index;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(index));
      event.dataTransfer.setDragImage(row, 0, row.offsetHeight / 2);
    });
    dragHandle.addEventListener('dragend', () => { draggedIndex = null; });
    row.addEventListener('dragover', event => {
      if (draggedIndex === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    });
    row.addEventListener('drop', event => {
      if (draggedIndex === null) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = row.getBoundingClientRect();
      const boundary = index + (event.clientY >= bounds.top + bounds.height / 2 ? 1 : 0);
      const destination = boundary > draggedIndex ? boundary - 1 : boundary;
      onMove(draggedIndex, destination);
      draggedIndex = null;
    });
    dragHandle.addEventListener('keydown', event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const destination = index + (event.key === 'ArrowUp' ? -1 : 1);
      if (onMove(index, destination)) {
        container.children[destination]?.querySelector('.task-custom-field-option-drag')?.focus();
      }
    });
    dragHandle.innerHTML = '<svg viewBox="0 0 12 18" width="12" height="18" aria-hidden="true" fill="currentColor"><circle cx="4" cy="4" r=".8"/><circle cx="8" cy="4" r=".8"/><circle cx="4" cy="9" r=".8"/><circle cx="8" cy="9" r=".8"/><circle cx="4" cy="14" r=".8"/><circle cx="8" cy="14" r=".8"/></svg>';
    const dot = document.createElement("button");
    dot.type = 'button';
    dot.className = "task-custom-field-option-dot";
    dot.setAttribute('aria-haspopup', 'menu');
    dot.setAttribute('aria-expanded', 'false');
    const selectedColor = metadata[index]?.color || ['red','green','gray'][index % 3];
    dot.value = Object.hasOwn(colors,selectedColor) ? selectedColor : Object.keys(colors).find(key=>colors[key]===selectedColor) || 'gray';
    dot.style.background = colorValue(dot.value);
    dot.setAttribute('data-task-custom-field-option-color', String(index));
    dot.setAttribute('aria-label', `选项 ${index + 1} 颜色`);
    dot.addEventListener('click', event => {
      event.stopPropagation();
      colorPicker.open(dot, dot.value, color => {
        metadata[index] = {...metadata[index], color};
        dot.value = color;
        dot.style.background = colorValue(color);
      });
    });

    const input = document.createElement("input");
    input.type = "text";
    input.value = option;
    input.maxLength = 128;
    input.placeholder = index === 0 ? "请输入选项内容（必填）" : "请输入选项内容";
    input.setAttribute("data-task-custom-field-option-input", String(index));
    input.setAttribute("aria-label", `选项 ${index + 1}`);

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "task-custom-field-option-remove";
    removeButton.innerHTML = deleteIcon;
    removeButton.setAttribute("data-task-custom-field-option-remove", String(index));
    removeButton.setAttribute("aria-label", `删除选项 ${index + 1}`);
    removeButton.disabled = !canRemove;

    row.append(dragHandle, dot, input, removeButton);
    container.append(row);
  });
}
