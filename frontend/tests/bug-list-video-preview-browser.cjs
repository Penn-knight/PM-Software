// Route-backed video attachment regression; does not start a server.

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1600, height: 1000}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const user = {id: 1, username: 'admin', display_name: '测试成员', company_role: 'admin', status: 'active'};
    const grants = {'bug:create': true, 'bug:update': true, 'field:update': true, 'field:manage': true};
    const names = ['待开始', '进行中', '已解决', '延期中', '已关闭'];
    const statuses = ['new', 'in_progress', 'fixed', 'deferred', 'closed'];
    const lists = [{id: 2, project_id: 1, name: '2026年', parent_id: 0}, {id: 3, project_id: 1, name: '1.7.2.0版本', parent_id: 2}];
    const groups = names.map((name, index) => ({id: index + 1, project_id: 1, bug_list_id: 3, name, sort_order: index + 1}));
    const bug = {id: 228, project_id: 1, title: '迁入清单的历史缺陷', bug_list_id: 3, bug_group_id: 2, status: 'in_progress', created_by: 1, assignee_id: 1, priority: 'P1', severity: 'major', attachments: [{id:99,file_name:'20261030_112520.mp4',content_type:'application/octet-stream',target_type:'bug',target_id:228}]};
    const oldOptions = ['新建', '进行中', '已修复', '已关闭', '重新激活', '已驳回', '已延期'].map((label, index) => ({id: ['new', 'in_progress', 'fixed', 'closed', 'reopened', 'rejected', 'deferred'][index], label, active: true, built_in: true, color: 'blue', position: index}));
    await page.addInitScript(user => {
      localStorage.setItem('token', 'fixture');
      localStorage.setItem('user', JSON.stringify(user));
      localStorage.setItem('activeProjectId', '1');
      localStorage.setItem('activeView', 'bugs');
    }, user);
    const videoBytes = await page.evaluate(async () => {
      const canvas=document.createElement('canvas');canvas.width=64;canvas.height=36;
      const initialContext=canvas.getContext('2d');initialContext.fillStyle='blue';initialContext.fillRect(0,0,64,36);
      const stream=canvas.captureStream(10),chunks=[];
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm'});
      const complete=new Promise(resolve=>recorder.onstop=()=>resolve());
      recorder.ondataavailable=event=>chunks.push(event.data);
      recorder.start();
      for(let frame=0;frame<10;frame++){
        const context=canvas.getContext('2d');context.fillStyle=frame%2?'red':'blue';context.fillRect(0,0,64,36);
        stream.getVideoTracks()[0].requestFrame();
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      recorder.stop();await complete;
      stream.getTracks().forEach(track=>track.stop());
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    });
    let downloadRequests=0;
    await page.route(/^https:\/\//, route => route.abort());
    await page.route('http://legacy-status.test/**', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname;
      if(pathname.endsWith('/activity-changes')) return route.abort();
      if(pathname.endsWith('/attachments/99/download')) { downloadRequests++; return downloadRequests<=2 ? route.fulfill({contentType:'video/webm',body:Buffer.from(videoBytes)}) : route.fulfill({status:403,contentType:'application/json',body:'{}'}); }
      if (pathname.startsWith('/api/')) {
        let data = {user, users: [user], token: 'fixture', projects: [{id: 1, name: '测试项目', owner_id: 1, permission_actor_id: 1, effective_permissions: grants}], members: [{user_id: 1}], effective_permissions: grants, matrix: {version: 1, grants: {}}, permissions: [], bugs: [bug], bug_lists: lists, bug_groups: groups, tasks: [], task_lists: [], task_groups: [], versions: [], modules: [], notifications: [], activity_logs: [], comments: [], attachments: [], test_cases: [], task_custom_fields: [], field_configurations: [{target: 'bug', field_key: 'status', options: oldOptions}]};
        if (pathname === '/api/v1/bugs/228/status' && request.method() === 'PATCH') {
          const value = request.postDataJSON().status;
          assert.match(value, /^group:/, 'must use group transition, never the retired enum');
          const group = groups.find(group => value === `group:${group.id}`);
          assert(group);
          bug.bug_group_id = group.id;
          bug.status = statuses[group.id - 1];
          data = {bug};
        } else if (pathname === '/api/v1/bugs/228') data = {bug, comments: [], attachments: []};
        return route.fulfill({contentType: 'application/json', body: JSON.stringify(data)});
      }
      const file = path.join(process.cwd(), 'frontend', pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({body: fs.readFileSync(file), contentType: ({'.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml'})[path.extname(file)] || 'application/octet-stream'});
    });
    await page.goto('http://legacy-status.test/');
    await page.waitForLoadState('networkidle');
    assert.deepEqual(errors, []);
    await page.locator('[data-bug-center-filter="all"]').click();
    const row = page.locator('#bugRows tr[data-bug-id="228"]');
    const trigger=row.locator('[data-bug-attachment-cell-trigger]');
    await trigger.locator('.bug-list-video-thumb').waitFor();
    assert.equal(downloadRequests,0,'collapsed video tiles must not download full videos');
    await trigger.click();
    const preview=page.locator('[data-bug-list-video-preview]');
    assert.equal(await preview.locator('.bug-list-video-name').textContent(),'20261030_112520.mp4');
    await preview.locator('.bug-list-video-cover img:not([hidden])').waitFor();
    assert.equal(downloadRequests,1,'opening the card generates one authenticated thumbnail');
    assert.equal(await preview.locator('.bug-list-video-cover').innerText(),'','no literal video placeholder');
    const pixels = await preview.locator('img').evaluate(image => {
      const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;
      const context=canvas.getContext('2d');context.drawImage(image,0,0,1,1);
      return Array.from(context.getImageData(0,0,1,1).data);
    });
    assert(pixels[0]>180 || pixels[2]>180,'thumbnail contains the actual red/blue video frame: '+JSON.stringify(pixels));
    if(process.env.VIDEO_PREVIEW_SCREENSHOT) await page.locator('[data-bug-attachment-popover]').screenshot({path:process.env.VIDEO_PREVIEW_SCREENSHOT});
    await preview.click();
    const dialog=page.locator('.bug-list-video-dialog');
    await dialog.waitFor();
    await dialog.locator('video').waitFor();
    assert.equal(await dialog.locator('video').evaluate(video=>video.controls && !video.autoplay),true);
    await page.waitForFunction(()=>document.querySelector('.bug-list-video-dialog video')?.readyState>=2);
    await dialog.locator('[data-close]').click();
    await dialog.waitFor({state:'detached'});
    await trigger.click();
    await preview.click();
    await dialog.getByText('附件预览加载失败',{exact:true}).waitFor();
    assert.equal(await dialog.locator('[data-download]').isVisible(),true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
    const thumbnailChecks = await page.evaluate(async () => {
      const {createVideoThumbnail}=await import('/video-thumbnail.js');
      let failed=false;
      try { await createVideoThumbnail(new Blob(['broken'],{type:'video/webm'}),{timeoutMs:100}); }
      catch { failed=true; }
      return {failed, cached:localStorage.getItem('attachment-thumbnail-cache:v1')?.includes('data:image/')};
    });
    assert.equal(thumbnailChecks.failed,true,'invalid videos fail safely');
    assert.equal(thumbnailChecks.cached,true,'raster covers persist for reuse');
    console.log('PASS actual video cover pixels, bounded authenticated thumbnail generation, cache, playback, filename, invalid video fallback and close.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
