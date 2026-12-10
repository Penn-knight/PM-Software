// Use the full report distributions, not the filtered/paginated list views.
export function projectReportCSV(metrics, sections) {
  const rows = [["统计分组", "指标", "数值", "占比"]];
  for (const [name, value] of metrics) rows.push(["项目概览", name, value, ""]);
  for (const section of sections) {
    for (const item of section.items || []) {
      const percent = Number(item.percent || 0);
      rows.push([section.title || section.key, item.label || item.key, item.count || 0,
        `${Number(percent.toFixed(1))}%`]);
    }
  }
  const cell = value => {
    const text = String(value);
    const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n");
}

export function configuredReportSections(report, configurations = {}) {
  if (report?.resolved_fields) return report.sections;
  const summary = report?.summary || {};
  return (report?.sections || []).map(section => {
    const configuration = configurations[section.key];
    if (!configuration) return section;
    const aliases = configuration.aliases || {};
    const distribution = summary[`${section.key}_distribution`];
    const counts = new Map();
    const source = distribution
      ? Object.entries(distribution)
      : (section.items || []).map(item => [item.key, item.count]);
    for (const [key, count] of source) {
      const canonical = aliases[key] || key;
      counts.set(canonical, (counts.get(canonical) || 0) + Number(count || 0));
    }
    const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
    const options = [...configuration.options].sort((a, b) => a.position - b.position);
    const seen = new Set();
    const items = [];
    const add = (key, label) => {
      if (seen.has(key)) return;
      seen.add(key);
      const count = counts.get(key) || 0;
      items.push({key, label, count, percent:total ? count * 100 / total : 0});
    };
    for (const option of options) {
      if (option.active !== false || counts.get(option.id) > 0) add(option.id, option.label);
    }
    // Historical/unknown values still contribute to the total and must remain visible.
    for (const [key, count] of counts) {
      if (count > 0) add(key, (section.items || []).find(item => item.key === key)?.label || key);
    }
    return {...section, items};
  });
}
