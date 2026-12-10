export const fieldTypeLabels = Object.freeze({
  text:'单行文本', multiline:'多行文本', 'single-select':'单选下拉',
  'multi-select':'多选下拉', radio:'单选框', checkbox:'复选框',
  person:'人名', date:'日期', number:'数值型',
});
export const fieldOptionTypes = new Set(['single-select','multi-select','radio','checkbox']);
export function fieldTypeIcon(type) {
  const icons = {
    text:'<path d="m2 13 3-10h2l3 10M3 9h6M11 5h4M11 8h4"/>',
    multiline:'<path d="m2 13 3-10h2l3 10M3 9h6M11 5h4M11 8h4M11 11h4"/>',
    'single-select':'<circle cx="8" cy="8" r="6"/><path d="m5 7 3 3 3-3"/>',
    'multi-select':'<path d="m2 4 1 1 2-2M7 4h7M2 8l1 1 2-2M7 8h7M2 12l1 1 2-2M7 12h7"/>',
    radio:'<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.5"/>',
    checkbox:'<rect x="2" y="2" width="12" height="12" rx="2"/><path d="m4.5 8 2 2 5-5"/>',
    person:'<circle cx="8" cy="5" r="2.4"/><path d="M2.5 14v-2a5.5 3 0 0 1 11 0v2"/>',
    date:'<rect x="2" y="3" width="12" height="11" rx="1"/><path d="M5 1v4M11 1v4M2 7h12"/>',
    number:'<path d="M5 2 3.5 14M12.5 2 11 14M2 6h12M1.5 10h12"/>',
  };
  return `<svg class="task-custom-field-created-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[type] || icons.text}</svg>`;
}
