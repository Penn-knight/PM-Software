const libraries = new Map();

export function loadLibrary(name, path) {
  if (globalThis[name]) return Promise.resolve(globalThis[name]);
  if (!libraries.has(name)) {
    libraries.set(name, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = path;
      const fail = () => { libraries.delete(name); script.remove(); reject(new Error('文档组件加载失败，请重试')); };
      script.onload = () => globalThis[name] ? resolve(globalThis[name]) : fail();
      script.onerror = fail;
      document.head.append(script);
    }));
  }
  return libraries.get(name);
}

export function documentPreviewKind(fileName) {
  const extension = String(fileName || '').split('.').pop().toLowerCase();
  if (['xlsx', 'xls', 'csv', 'ods'].includes(extension)) return 'spreadsheet';
  if (extension === 'docx') return 'word';
  if (['xmind', 'mm', 'opml'].includes(extension)) return 'mindmap';
  if (extension === 'pdf') return 'pdf';
  if (['txt', 'md', 'log', 'json'].includes(extension)) return 'text';
  return 'unsupported';
}

export async function createDocumentPreview(media, fileName) {
  const kind = documentPreviewKind(fileName);
  const root = document.createElement('div');
  root.className = 'attachment-document-preview';
  if (kind === 'mindmap') {
    const roots = await readMindmap(media.blob, fileName);
    const tabs = document.createElement('nav');
    tabs.className = 'attachment-sheet-tabs';
    tabs.setAttribute('aria-label', '思维导图画布');
    const canvas = document.createElement('div'); canvas.className = 'attachment-mindmap';
    function branch(topic, depth = 0, budget = {left: 5000}) {
      const node = document.createElement('li');
      if (depth > 100 || --budget.left < 0) { node.textContent = '更多节点请下载查看'; return node; }
      const children = topic.children || [];
      const details = document.createElement('details'); details.open = true;
      const label = document.createElement('summary'); label.textContent = topic.title || '未命名主题';
      details.append(label);
      if (children.length) { const list = document.createElement('ul'); for (const child of children) list.append(branch(child,depth+1,budget)); details.append(list); }
      node.append(details); return node;
    }
    const show = index => { const list = document.createElement('ul'); list.append(branch(roots[index])); canvas.replaceChildren(list); [...tabs.children].forEach((tab,i)=>tab.setAttribute('aria-pressed',String(i===index))); };
    roots.forEach((topic,index)=>{const tab=document.createElement('button');tab.type='button';tab.textContent=topic.title || `画布 ${index+1}`;tab.onclick=()=>show(index);tabs.append(tab);});
    if (!roots.length) throw new Error('思维导图没有可预览的主题');
    root.append(tabs,canvas);show(0);
  } else if (kind === 'spreadsheet') {
    const XLSX = await loadLibrary('XLSX', '/vendor/xlsx.full.min.js');
    const workbook = XLSX.read(await media.blob.arrayBuffer(), { type: 'array', cellStyles: true });
    const tabs = document.createElement('nav');
    tabs.className = 'attachment-sheet-tabs';
    tabs.setAttribute('aria-label', '工作表');
    const content = document.createElement('div');
    content.className = 'attachment-sheet-content';
    const showSheet = name => {
      const table = document.createElement('table');
      const sheet = workbook.Sheets[name];
      const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
      const cols = document.createElement('colgroup');
      let totalWidth = 0;
      for (let c = range.s.c; c <= range.e.c; c++) {
        const spec = sheet['!cols']?.[c];
        const width = spec?.hidden ? 0 : (spec?.wpx || (spec?.wch ? spec.wch * 7 + 5 : 80));
        const col = document.createElement('col'); col.style.width = `${width}px`;
        cols.append(col); totalWidth += width;
      }
      table.append(cols);
      table.style.width = `${totalWidth}px`;
      for (let r = range.s.r; r <= range.e.r; r++) {
        const row = document.createElement('tr');
        const rowSpec = sheet['!rows']?.[r];
        if (rowSpec?.hidden) row.hidden = true;
        row.style.height = `${rowSpec?.hpx || (rowSpec?.hpt ? rowSpec.hpt * 4 / 3 : 24)}px`;
        for (let c = range.s.c; c <= range.e.c; c++) {
          const merge = sheet['!merges']?.find(m => r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c);
          if (merge && (r !== merge.s.r || c !== merge.s.c)) continue;
          const value = sheet[XLSX.utils.encode_cell({r, c})];
          const cell = document.createElement('td');
          if (sheet['!cols']?.[c]?.hidden) cell.hidden = true;
          if (merge) { cell.rowSpan = merge.e.r - merge.s.r + 1; cell.colSpan = merge.e.c - merge.s.c + 1; }
          cell.textContent = value ? String(value.w ?? XLSX.utils.format_cell(value)) : '';
          const fill = value?.s?.fgColor?.rgb;
          if (/^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(fill || '')) cell.style.backgroundColor = `#${fill.slice(-6)}`;
          row.append(cell);
        }
        table.append(row);
      }
      content.replaceChildren(table);
      for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.textContent === name));
    };
    for (const name of workbook.SheetNames) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.onclick = () => showSheet(name);
      tabs.append(button);
    }
    root.append(tabs, content);
    if (workbook.SheetNames.length) showSheet(workbook.SheetNames[0]);
  } else if (kind === 'word') {
    const mammoth = await loadLibrary('mammoth', '/vendor/mammoth.browser.js');
    const result = await mammoth.convertToHtml({ arrayBuffer: await media.blob.arrayBuffer() });
    const frame = document.createElement('iframe');
    frame.title = fileName;
    frame.setAttribute('sandbox', '');
    frame.srcdoc = `<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline';"><style>body{max-width:900px;margin:32px auto;padding:24px;color:#243247;font:16px/1.8 sans-serif}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:8px}</style></head><body>${result.value}</body></html>`;
    root.append(frame);
  } else if (kind === 'pdf') {
    const frame = document.createElement('iframe');
    frame.title = fileName;
    frame.src = media.url;
    root.append(frame);
  } else if (kind === 'text') {
    const text = document.createElement('pre');
    text.textContent = await media.blob.text();
    root.append(text);
  } else {
    const message = document.createElement('p');
    message.textContent = '此格式暂不支持在线预览，可下载后打开。';
    const download = document.createElement('a');
    download.href = media.url;
    download.download = fileName;
    download.textContent = '下载附件';
    root.append(message, download);
  }
  return root;
}

export function normalizeXmindTopic(topic, depth = 0) {
  if (depth > 100) return {title: '更多节点请下载查看', children: []};
  return {title: String(topic?.title || ''), children: [...(topic?.children?.attached || []), ...(topic?.children?.detached || [])].map(child=>normalizeXmindTopic(child,depth+1))};
}

async function readMindmap(blob, fileName) {
  let xml;
  if (fileName.toLowerCase().endsWith('.xmind')) {
    const XLSX = await loadLibrary('XLSX','/vendor/xlsx.full.min.js');
    const archive = XLSX.CFB.read(new Uint8Array(await blob.arrayBuffer()),{type:'array'});
    const json = XLSX.CFB.find(archive,'content.json');
    if (json?.content) {
      const sheets = JSON.parse(new TextDecoder().decode(new Uint8Array(json.content)));
      return (Array.isArray(sheets) ? sheets : [sheets]).filter(sheet=>sheet.rootTopic).map(sheet=>normalizeXmindTopic(sheet.rootTopic));
    }
    const content = XLSX.CFB.find(archive,'content.xml');
    if (!content?.content) throw new Error('无法读取此 XMind 文件，请检查文件是否损坏或加密');
    xml = new TextDecoder().decode(new Uint8Array(content.content));
  } else xml = await blob.text();
  const doc = new DOMParser().parseFromString(xml,'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('思维导图格式无效');
  const convert = (element, depth=0) => ({
    title: element.getAttribute('TEXT') || element.getAttribute('text') || [...element.children].find(child=>child.localName==='title')?.textContent || '未命名主题',
    children: depth>100 ? [] : [...element.querySelectorAll('topic, node, outline')].filter(child=>{
      let parent=child.parentElement;
      while(parent && parent!==element && !['topic','node','outline'].includes(parent.localName)) parent=parent.parentElement;
      return parent===element;
    }).map(child=>convert(child,depth+1)),
  });
  return [...doc.querySelectorAll('topic, node, outline')].filter(element=>!element.parentElement?.closest('topic, node, outline')).map(element=>convert(element));
}
