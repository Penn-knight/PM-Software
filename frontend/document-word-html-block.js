// The editor API accepts at most 8 MiB of document content.
export const maxHTMLBlockBytes = 8 * 1024 * 1024;

function action(label, onClick) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.onclick = onClick;
  return element;
}

function previewDocument(html) {
  // A template parses without loading subresources into the editor's origin.
  const source = document.createElement('template');
  source.innerHTML = html;
  for (const el of source.content.querySelectorAll('base,meta,link,script,iframe,object,embed,frame,frameset,template,noscript,math')) el.remove();
  const svgElements = new Set('svg g path rect circle ellipse line polyline polygon text tspan title desc defs linearGradient radialGradient stop clipPath mask'.split(' '));
  for (const el of source.content.querySelectorAll('*')) {
    if (el.namespaceURI === 'http://www.w3.org/2000/svg' && !svgElements.has(el.localName)) {
      el.remove();
      continue;
    }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || ['srcdoc','srcset','target','action','formaction','ping','autofocus','is'].includes(name) ||
          (name === 'href' && !attr.value.startsWith('#')) ||
          (name === 'src' && !(el.tagName === 'IMG' && /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(attr.value)))) {
        el.removeAttribute(attr.name);
      }
    }
  }
  const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'";
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">' + source.innerHTML;
}

export function renderHTMLBlock(host, model, {page, save, edit}) {
  const panel = document.createElement('section');
  panel.className = 'word-html-panel';
  panel.setAttribute('aria-label', 'HTML 块');
  const toolbar = document.createElement('div');
  toolbar.className = 'word-html-tools';
  const message = document.createElement('div');
  message.className = 'word-html-message';
  message.setAttribute('role', 'status');
  const full = action('⛶', async () => {
    try {
      if (document.fullscreenElement === host) await document.exitFullscreen();
      else await host.requestFullscreen();
    } catch {
      message.textContent = '当前浏览器无法进入全屏';
    }
  });
  full.className = 'word-html-full';
  const syncFull = () => {
    const active = document.fullscreenElement === host;
    full.setAttribute('aria-label', active ? '退出全屏' : '进入全屏');
    full.title = full.getAttribute('aria-label');
  };
  host.onfullscreenchange = syncFull;
  syncFull();
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = '.html,.htm,text/html';
  picker.hidden = true;
  const upload = action(model.value ? '更换 HTML 文件' : '拖拽 HTML 文件到这里，或点击上传', () => picker.click());
  let pending = 0;
  const acceptFile = async file => {
    const attempt = ++pending;
    if (!file || !page.isContentEditable || !host.contains(panel)) return;
    if (!/\.html?$/i.test(file.name)) {
      message.textContent = '请选择 HTML 文件（.html 或 .htm）';
      return;
    }
    if (file.size > maxHTMLBlockBytes) {
      message.textContent = 'HTML 文件超过文档大小上限';
      return;
    }
    try {
      const value = await file.text();
      if (attempt !== pending || !host.contains(panel) || !page.isContentEditable) return;
      if (!value.trim()) {
        message.textContent = 'HTML 文件为空';
        return;
      }
      const next = {...model, title: file.name.slice(0, 255), value};
      if (new TextEncoder().encode(JSON.stringify(next)).length > maxHTMLBlockBytes) {
        message.textContent = 'HTML 文件超过文档大小上限';
        return;
      }
      save(next);
    } catch {
      if (attempt === pending) message.textContent = '读取文件失败，请重试';
    }
  };
  picker.onchange = () => { acceptFile(picker.files[0]); picker.value = ''; };
  panel.ondragover = event => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = page.isContentEditable ? 'copy' : 'none';
    panel.classList.toggle('word-html-dragging', page.isContentEditable);
  };
  panel.ondragleave = event => { if (!panel.contains(event.relatedTarget)) panel.classList.remove('word-html-dragging'); };
  panel.ondrop = event => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    panel.classList.remove('word-html-dragging');
    acceptFile(event.dataTransfer.files[0]);
  };
  if (model.value) {
    const frame = document.createElement('iframe');
    frame.className = 'word-html-preview';
    frame.title = model.type;
    frame.setAttribute('sandbox', '');
    frame.referrerPolicy = 'no-referrer';
    frame.srcdoc = previewDocument(model.value);
    panel.append(frame);
    if (page.isContentEditable) {
      const editSource = action('编辑代码', edit);
      editSource.setAttribute('aria-label', '编辑HTML 块');
      toolbar.append(upload, editSource);
    }
  } else {
    const welcome = document.createElement('div');
    welcome.className = 'word-html-welcome';
    const heading = document.createElement('div');
    heading.className = 'word-html-heading';
    heading.setAttribute('role', 'heading');
    heading.setAttribute('aria-level', '1');
    heading.textContent = '欢迎使用 HTML 块';
    const description = document.createElement('p');
    description.textContent = 'HTML 块是文档中的网页展示工具，可以让你在文档中协同编写和预览网页。';
    welcome.append(heading, description);
    if (page.isContentEditable) {
      upload.className = 'word-html-upload';
      const group = document.createElement('span');
      group.className = 'word-html-upload-group';
      const sheet = document.createElement('span');
      sheet.className = 'word-html-upload-sheet';
      sheet.setAttribute('aria-hidden', 'true');
      const caption = document.createElement('span');
      caption.textContent = upload.textContent;
      group.append(sheet, caption);
      upload.replaceChildren(group);
      welcome.append(upload);
    }
    panel.append(welcome);
  }
  toolbar.append(full);
  if (page.isContentEditable) panel.append(picker);
  panel.append(toolbar, message);
  host.replaceChildren(panel);
}
