export const fieldColors = Object.freeze({red:'#e45b65',orange:'#d38b46',yellow:'#b49737',green:'#289b70',teal:'#259ba5',blue:'#4d83d4',indigo:'#787bc7',purple:'#a174ce',pink:'#cd79a3',gray:'#8893a5',lime:'#69b800',white:'#ffffff'});
const severityPriorities = new Map([
  ['blocker', 'P0'], ['critical', 'P1'], ['major', 'P2'], ['minor', 'P3'], ['suggestion', 'P4'],
]);
export function severityPriority(value) {
  return severityPriorities.get(value);
}
export function fieldColor(value) {
  return fieldColors[value] || (/^#[0-9a-f]{6}$/i.test(value || '') ? value : fieldColors.gray);
}
export function activeFieldOptions(configuration) {
  return (configuration?.options || []).filter(option => option.active !== false).sort((a,b) => a.position-b.position).map(option => ({...option}));
}
export function buildFieldOptions(labels, metadata = [], existing = []) {
  if (!labels.length) throw new Error('至少保留一个选项');
  const seen = new Set();
  const options = labels.map((value, index) => {
    const label = String(value).trim();
    if (!label) throw new Error('选项名称不能为空');
    if (seen.has(label.toLocaleLowerCase())) throw new Error('选项名称不能重复');
    seen.add(label.toLocaleLowerCase());
    const color = metadata[index]?.color || 'gray';
    const token = Object.hasOwn(fieldColors,color) ? color : Object.keys(fieldColors).find(key=>fieldColors[key].toLowerCase()===color.toLowerCase());
    if (!token) throw new Error('请选择支持的选项颜色');
    return {...metadata[index], id: metadata[index]?.id || '', label, color:token, position:index, active:true};
  });
  const retainedIDs = new Set(options.map(option => option.id));
  for (const option of existing) {
    if (!retainedIDs.has(option.id)) options.push({...option, active:false, position:options.length});
  }
  return options;
}
