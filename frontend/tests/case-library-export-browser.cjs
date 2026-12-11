const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
 const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'msedge',headless:true});
 try {
  const page = await browser.newPage({viewport:{width:1800,height:1000}});
  const user = {id:1,username:'alice',company_role:'admin'};
  const items = [{id:1,project_id:1,module_id:1,title:'其他功能用例',priority:'P1',case_type:'functional',status:'in_library',created_by:1}];
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','ai');},user);
  await page.route('https://**',r=>r.abort());
  await page.route('http://library.test/**',async route=>{
   const req=route.request(),p=new URL(req.url()).pathname;
   if(p.startsWith('/api/')) {
    let data={token:'fixture',user,projects:[{id:1,name:'项目',owner_id:1}],users:[user],members:[user],modules:[{id:1,name:'绩效'}],versions:[],tasks:[],bugs:[],jobs:[],permissions:[],test_cases:items,steps_by_test_case:{1000:[{action:'打开界面',expected_result:'显示界面'},{action:'点击按钮',expected_result:'显示提示'}],1:[{action:'进入绩效页面',expected_result:'显示绩效'}]}};
    return route.fulfill({json:data});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   await route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css'})[path.extname(file)]||'text/plain'});
  });
  const exportItems=Array.from({length:180}, (_,i)=>({...items[0],id:1000+i,import_feature:'导出验证',source:'ai',title:`用例 ${i+1}`,remark:'保留备注'}));
  exportItems[1].remark = null;
  exportItems[2].remark = '[策划待确认] A|B\n来源：设计稿 2.3';
  items.push(...exportItems);
  await page.goto('http://library.test/');await page.waitForLoadState('networkidle');
  await page.locator('.rail-item[data-view="testcases"]').click();
  await page.locator('#caseLibraryModules-all button').filter({hasText:'导出验证'}).click();
  const exportButton=page.getByRole('button',{name:'导出用例',exact:true});
  assert.equal(await exportButton.isVisible(),false);
  const readExport=async()=>{
    const [download]=await Promise.all([page.waitForEvent('download'),exportButton.click()]);
    assert.equal(download.suggestedFilename(),'测试用例-导出验证.xlsx');
    const XLSX=require('../vendor/xlsx.full.min.js');
    const book=XLSX.read(fs.readFileSync(await download.path()));
    return XLSX.utils.sheet_to_json(book.Sheets['测试用例'],{header:1});
  };
  await page.locator('#caseLibraryRows [data-case-select="1000"]').check();
  const partial=await readExport();
  assert.deepEqual(partial[0],['序号','模块','测试点','等级','前置条件','操作步骤','预期结果','备注']);
  assert.equal(partial.length,2);
  assert.equal(partial[1][0],1);
  assert.deepEqual(partial[1].slice(5),['1. 打开界面\n2. 点击按钮','1. 显示界面\n2. 显示提示','保留备注']);
  await page.locator('#caseLibraryWorkspace [data-case-select-all]').check();
  assert(await page.locator('#caseLibraryRows tr').count()<180);
  const full=await readExport();
  assert.equal(full.length,181);
  assert.deepEqual(full.slice(1).map(row=>row[2]),exportItems.map(item=>item.title));
  assert.deepEqual(full.slice(1).map(row=>row[0]), exportItems.map((_, i) => i+1));
  assert.equal(full[2][7], '');
  assert.equal(full[3][7], exportItems[2].remark);
  assert.deepEqual(errors,[]);
  console.log('PASS selected XLSX download, eight columns, multiline steps and 180 cases across pages');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
