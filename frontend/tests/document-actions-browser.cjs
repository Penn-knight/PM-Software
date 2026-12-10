const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1600,height:900}});
    const user = {id:7,username:'tester',display_name:'测试成员',company_role:'admin',status:'active'};
    let documents = [{id:50,project_id:3,file_name:'需求.txt',access:{can_read:true,can_edit:true,can_manage:true,can_delete:true},document_path:'project',uploaded_by:7,created_at:'2026-10-27T08:00:00Z'}];
    const calls = [], errors = []; let failDelete = true;
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(user => {
      localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));
      localStorage.setItem('activeProjectId','3');localStorage.setItem('activeView','documents');
    }, user);
    await page.route('https://**', route => route.abort());
    await page.route('http://documents.test/**', async route => {
      const req = route.request(), url = new URL(req.url()), p = url.pathname;
      if (p.startsWith('/api/')) {
        let data = {token:'fixture',user,projects:[{id:3,name:'项目',owner_id:7}],users:[user],members:[{user_id:7}],modules:[],versions:[],tasks:[],bugs:[],jobs:[],permissions:[],test_cases:[],activity_logs:[]};
        if (p === '/api/v1/projects/3/documents') {
          if (req.method() === 'POST') {
            calls.push({method:'POST',replace:url.searchParams.get('replace_id')});
            assert.match(req.headers()['content-type'], /multipart\/form-data/);
            documents[0].created_at = '2026-10-28T08:00:00Z';
          } else if (req.method() === 'DELETE') {
            calls.push({method:'DELETE',id:req.postDataJSON().id});
            if (failDelete) {failDelete=false;return route.fulfill({status:500,json:{error:'删除失败，请重试'}});}
            documents = [];
          }
          data = {documents};
        }
        return route.fulfill({json:data});
      }
      const file = path.join(__dirname,'..',p==='/'?'index.html':p);
      return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(file)] || 'text/plain'});
    });
    await page.goto('http://documents.test/');await page.waitForLoadState('networkidle');
    await page.locator('.rail-item[data-view="documents"]').click();
    const row = page.locator('[data-document-id="50"]');
    await row.waitFor();
    assert.deepEqual(await page.locator('.document-content-table th').allTextContents(), ['名称','创建人','操作','最近修改时间↓']);
    const update = row.getByRole('button',{name:'更新',exact:true}), remove = row.getByRole('button',{name:'删除',exact:true});
    const picker = page.waitForEvent('filechooser');await update.click();
    await (await picker).setFiles({name:'replacement.txt',mimeType:'text/plain',buffer:Buffer.from('replacement text')});
    await page.getByRole('dialog',{name:'更新文档文件'}).getByRole('button',{name:'确认更新',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[data-document-id="50"]')?.textContent.includes('2026-10-28'));
    assert.deepEqual(calls,[{method:'POST',replace:'50'}]);
    assert.match(await row.innerText(), /需求.txt/);
    assert.equal(await page.locator('#documentFilePreview').count(),0);
    const deleteDialog=page.getByRole('dialog',{name:'删除文档'});
    await remove.click();await deleteDialog.getByRole('button',{name:'取消',exact:true}).click();
    assert.equal(calls.length,1);
    await remove.click();await deleteDialog.getByRole('button',{name:'确认删除',exact:true}).click();
    await page.getByText('删除失败，请重试',{exact:true}).waitFor();
    assert.equal(await row.count(),1);assert.equal(await remove.isEnabled(),true);
    const metrics = await row.evaluate(el => {
      const cell = el.querySelector('.document-list-actions').parentElement, button=cell.querySelector('button');
      const a=cell.getBoundingClientRect(),b=button.getBoundingClientRect();
      return {offset:Math.abs(a.y+a.height/2-b.y-b.height/2),color:getComputedStyle(button).color,deleteColor:getComputedStyle(cell.querySelector('[data-document-inline-action="delete"]')).color};
    });
    assert.ok(metrics.offset<=1);assert.notEqual(metrics.color,metrics.deleteColor);
    await page.screenshot({path:'.cache/document-actions.png'});
    await remove.click();await deleteDialog.getByRole('button',{name:'确认删除',exact:true}).click();await row.waitFor({state:'detached'});
    await page.reload();await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('[data-document-id="50"]').count(),0);
    assert.deepEqual(calls,[{method:'POST',replace:'50'},{method:'DELETE',id:50},{method:'DELETE',id:50}]);
    assert.deepEqual(errors,[]);
    console.log('PASS: document action column, replacement, deletion cancellation/failure/retry, refresh and vertical alignment');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
