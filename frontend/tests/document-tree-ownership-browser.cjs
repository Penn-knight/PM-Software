const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function run(origin) {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const docs = '/api/v1/projects/1/documents';
    const auth = await page.request.post(origin+'/api/v1/auth/login',{data:{username:'alice',password:'alice123'}});
    const {token} = await auth.json();
    assert.ok(token);
    async function seed(method, path, data, authToken=token) {
      const response = await page.request.fetch(origin+path,{method,data,headers:{Authorization:'Bearer '+authToken}});
      assert.ok(response.ok(),path+' '+await response.text());
      return response.json();
    }
    await seed('POST','/api/v1/projects/1/members',{user_id:3,role:'developer'});
    const folder = async path=>seed('POST',docs+'/folders',{path});
    const file = async (folder,name)=>(await seed('POST',docs+'/create',{kind:'document',name,folder})).attachment.id;
    await folder('project/日程');
    await folder('project/日程/一季度');
    const first = await file('project/日程/一季度','会议');
    await folder('shared/交接目录');
    await folder('shared/交接目录/附录');
    const child = await file('shared/交接目录/附录','正文');
    const standalone = await file('shared','交接文档');
    async function download(id, authToken) {
      const response=await page.request.get(origin+'/api/v1/attachments/'+id+'/download',{headers:{Authorization:'Bearer '+authToken}});
      assert.ok(response.ok());
      return response.body();
    }
    const original=await download(child,token);
    assert.ok(original.length);
    await seed('PATCH',docs+'/'+standalone+'/collaborators',{user_id:3,role:'reader'});
    await seed('PATCH',docs+'/folders/collaborators?folder='+encodeURIComponent('shared/交接目录'),{user_id:3,role:'reader'});

    const documentsTab = page.locator('.rail-item[data-view="documents"]');
    const root = scope=>page.locator('[data-document-folder="'+scope+'"]');
    const rootToggle = scope=>root(scope).locator('..').locator('[data-folder-expand]');
    const nestedToggle = path=>page.locator('[data-folder-select="'+path+'"]').locator('..').locator('[data-folder-expand]');
    const treeFile = id=>page.locator('[data-document-tree-file="'+id+'"]');
    const fileRow = id=>page.locator('tr[data-document-id="'+id+'"]');
    const folderRow = name=>page.locator('tr').filter({has:page.getByRole('button',{name,exact:true})});
    async function openDocumentsAfterLogin(username) {
      await page.locator('#halo-username').fill(username);
      await page.locator('#halo-password').fill(username+'123');
      await page.locator('#halo-submit').click();
      await documentsTab.click();
    }
    async function login(username) {
      await openDocumentsAfterLogin(username);
      await page.locator('#documentContentList table').waitFor();
    }
    async function logout() {
      await page.locator('#userAvatarButton').click();
      await page.locator('#logoutButton').click();
      await page.locator('#halo-submit').waitFor();
    }
    async function reload() {
      await page.reload();
      await page.locator('#documentContentList table').waitFor();
    }
    async function expectToggle(toggle, expanded) {
      await toggle.and(page.locator('[aria-expanded="'+expanded+'"]')).waitFor({state:'attached'});
    }

    const project = rootToggle('project'), shared = rootToggle('shared');
    const parent = nestedToggle('project/日程'), branch = nestedToggle('project/日程/一季度');
    const selectedFolder=page.locator('[data-folder-select="project/日程/一季度"]');
    const projectsTab = page.locator('.rail-item[data-view="projects"]');
    const library = '**/api/v1/projects/1/documents?library=1';
    // Record what can actually be painted, including frames before the library arrives.
    function observeTreePaints(fileID) {
      const visible = element => Boolean(element?.checkVisibility({visibilityProperty:true}));
      const states = window.documentTreePaints = [];
      function sample() {
        const navigation = document.querySelector('[aria-label="文档导航"]');
        if (visible(navigation) && /正在加载|加载中/.test(navigation.innerText)) window.loadingNoticePainted = true;
        const project = document.querySelector('[data-document-folder="project"]');
        if (document.body?.dataset.activeView === 'documents' && visible(project)) {
          const branch = document.querySelector('[data-folder-select="project/日程/一季度"]');
          const toggleOf = button => button?.parentElement.querySelector('[data-folder-expand]');
          const state = [
            toggleOf(project)?.getAttribute('aria-expanded'),
            visible(branch),
            toggleOf(branch)?.getAttribute('aria-expanded'),
            visible(document.querySelector('[data-document-tree-file="'+fileID+'"]'))
          ].join('/');
          if (states.at(-1) !== state) states.push(state);
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    }
    await page.addInitScript(observeTreePaints,first);
    await page.goto(origin);
    const twoFrames = () => page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    async function openWithDelayedLibrary(action, open, warm = false) {
      await page.evaluate(()=>{window.documentTreePaints.length=0; window.loadingNoticePainted=false;});
      let release;
      const gate = new Promise(resolve=>{release=resolve;});
      const held = [];
      const hold = route=>{
        const request = gate.then(()=>route.continue());
        held.push(request);
        return request;
      };
      await page.route(library,hold);
      try {
        await open();
        await page.locator('body[data-active-view="documents"]').waitFor();
        await twoFrames();
        assert.ok(!await page.evaluate(()=>window.loadingNoticePainted), action+' should open without a loading caption');
        if (warm) assert.ok(await selectedFolder.isVisible(),'returning to the documents tab should retain the loaded tree');
      } finally {
        release();
        await Promise.all(held);
        await page.unroute(library,hold);
      }
    }
    async function checkFirstPaint(expanded, action, open, warm) {
      await openWithDelayedLibrary(action,open,warm);
      await selectedFolder.waitFor();
      await expectToggle(branch,expanded);
      await treeFile(first).waitFor({state:expanded?'visible':'hidden'});
      await twoFrames();
      assert.ok(!await page.evaluate(()=>window.loadingNoticePainted), action+' should finish without a loading caption');
      assert.deepEqual(await page.evaluate(()=>window.documentTreePaints),
        ['true/true/'+expanded+'/'+expanded],action+' should paint the saved directory state from its first visible frame');
    }
    async function checkNavigation(expanded) {
      await projectsTab.click();
      await checkFirstPaint(expanded,'tab switch',()=>documentsTab.click(),true);
      await checkFirstPaint(expanded,'browser reload',()=>page.reload(),false);
      await projectsTab.click();
      await checkFirstPaint(expanded,'return after reloading another section',async()=>{
        await page.reload();
        await documentsTab.click();
      });
      await logout();
      await checkFirstPaint(expanded,'login',()=>openDocumentsAfterLogin('alice'),false);
    }
    async function expectQuarterSelected() {
      await selectedFolder.and(page.locator('[aria-current="page"]')).waitFor({state:'attached'});
      await fileRow(first).waitFor();
      assert.equal(await page.locator('#documentFolderTitle').innerText(),'一季度');
    }
    await openWithDelayedLibrary('first visit',()=>openDocumentsAfterLogin('alice'));
    await page.locator('#documentContentList table').waitFor();
    await project.click();
    await parent.click();
    await branch.click();
    await shared.click();
    await treeFile(first).waitFor();
    await selectedFolder.click();
    await checkNavigation(true);
    await reload();
    await treeFile(first).waitFor();
    await expectQuarterSelected();
    await expectToggle(shared,true);
    await branch.click();
    await checkNavigation(false);
    await projectsTab.click();
    await page.route(library,route=>route.fulfill({status:403,json:{error:'权限不足'}}));
    await documentsTab.click();
    const errorNotice = page.locator('.document-navigation').getByText('暂时无法加载目录');
    await errorNotice.waitFor();
    await page.unroute(library);
    await projectsTab.click();
    await documentsTab.click();
    await expectQuarterSelected();
    await expectToggle(branch,false);
    await errorNotice.waitFor({state:'hidden'});
    const secondTab = await context.newPage();
    try {
      await secondTab.goto(origin);
      const otherToggle = secondTab.locator('[data-folder-select="project/日程/一季度"]').locator('..').locator('[data-folder-expand]');
      const otherFile = secondTab.locator('[data-document-tree-file="'+first+'"]');
      await otherToggle.waitFor();
      assert.equal(await otherToggle.getAttribute('aria-expanded'),'false');
      await otherToggle.click();
      await treeFile(first).waitFor();
      await branch.click();
      await otherFile.waitFor({state:'hidden'});
    } finally { await secondTab.close(); }
    await logout();
    await login('bob');
    await expectToggle(project,false);
    await expectToggle(shared,false);
    await root('shared').click();
    await fileRow(standalone).waitFor();
    await folderRow('交接目录').waitFor();
    await logout();
    await login('alice');
    await expectQuarterSelected();
    await expectToggle(project,true);
    await expectToggle(parent,true);
    await expectToggle(branch,false);
    await expectToggle(shared,true);
    await project.click();
    await reload();
    await expectToggle(project,false);
    await expectQuarterSelected();
    const search=page.locator('#documentFolderSearch');
    await search.fill('会议');
    await treeFile(first).waitFor();
    await search.fill('');
    await expectToggle(project,false);
    await project.click();
    await expectToggle(parent,true);
    await expectToggle(branch,false);
    console.log('PASS Chrome: first painted tree across navigation, reload and login, browser tab sync and per-account expansion states');

    async function transfer(row) {
      await row.getByRole('button',{name:'分享',exact:true}).click();
      const dialog=page.locator('dialog.document-collaborators[open]');
      await dialog.getByRole('button',{name:'管理协作者'}).click();
      const member=dialog.locator('.share-member-row').filter({hasText:/bob/i});
      await member.getByRole('button').click();
      await dialog.getByRole('menuitem',{name:'设为所有者'}).click();
      await page.getByRole('button',{name:'确认移交'}).click();
      await member.locator('.share-owner-badge').waitFor();
      await dialog.getByRole('button',{name:'返回分享'}).click();
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
    }
    await root('shared').click();
    await transfer(fileRow(standalone));
    await transfer(folderRow('交接目录'));
    await reload();
    await root('shared').click();
    await fileRow(standalone).waitFor();
    await folderRow('交接目录').waitFor();
    await logout();
    await login('bob');
    await root('project').click();
    await fileRow(standalone).waitFor();
    await folderRow('交接目录').getByRole('button',{name:'交接目录',exact:true}).click();
    const appendixPath=await folderRow('附录').getAttribute('data-document-path');
    await folderRow('附录').getByRole('button',{name:'附录',exact:true}).click();
    await fileRow(child).waitFor();
    const appendixToggle=nestedToggle(appendixPath);
    if(await appendixToggle.getAttribute('aria-expanded')==='false')await appendixToggle.click();
    await treeFile(child).waitFor();
    const recipientToken=await page.evaluate(()=>localStorage.getItem('token'));
    assert.deepEqual(await download(child,recipientToken),original);
    await root('shared').click();
    assert.equal(await fileRow(standalone).count(),0);
    assert.equal(await folderRow('交接目录').count(),0);
    console.log('PASS Chrome: file and nested folder ownership transfers through the sharing dialog, former collaborator access and folder contents');

    const admin=await page.request.post(origin+'/api/v1/auth/login',{data:{username:'admin',password:'admin123'}});
    const {token:adminToken}=await admin.json();
    const {project:other}=await seed('POST','/api/v1/projects',{name:'第二个项目',code:'DOCTREE'},adminToken);
    await seed('POST','/api/v1/projects/'+other.id+'/members',{user_id:2,role:'developer'},adminToken);
    await seed('POST','/api/v1/projects/'+other.id+'/documents/folders',{path:'project/另一个目录'});
    await logout();
    await login('alice');
    async function switchProject(id) {
      await page.locator('#globalProjectSwitcher').click();
      await page.locator('[data-switch-project="'+id+'"]').click();
    }
    await switchProject(other.id);
    await root('project').click();
    await folderRow('另一个目录').waitFor();
    await expectToggle(project,false);
    await switchProject(1);
    await root('shared').and(page.locator('[aria-current="page"]')).waitFor();
    await expectToggle(parent,true);
    await expectToggle(branch,false);
    await expectToggle(project,true);
    console.log('PASS Chrome: switching projects restores each document tree independently');
  } finally { await browser.close(); }
}

withIsolatedApp(run).catch(error=>{console.error(error);process.exitCode=1;});
