const path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
(async () => {
 const browser = await chromium.launch({channel:'msedge',headless:true});
 try {
  const page = await browser.newPage({viewport:{width:1800,height:1100}});
  const user = {id:1,username:'alice',company_role:'admin'};
  const item = {id:1,project_id:1,module_id:1,title:'绩效计算规则校验',precondition:'用户已登录系统，具有绩效模块访问权限。\n当前季度存在已提交的绩效数据。',priority:'P1',case_type:'functional',status:'pending_review',version_id:2,assignee_id:1};
  let steps = [{action:'进入绩效模块，选择当前季度并打开绩效计算页面。',expected_result:'显示当前季度的绩效数据，包含人员、评分及计算状态。'}, {action:'2.原步骤二',expected_result:'原结果二'}];
  const writes=[],errors=[]; let failSteps=true,failDelete=true;
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(user=>{localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','ai');},user);
  await page.route('https://**',r=>r.abort());
  await page.route('http://review.test/**',async route=>{
   const req=route.request(),p=new URL(req.url()).pathname;
   if(p.startsWith('/api/')) {
    let data={user,token:'fixture',projects:[{id:1,name:'项目',owner_id:1}],users:[user],members:[user],modules:[{id:1,name:'绩效'}],versions:[],tasks:[],bugs:[],jobs:[],permissions:[],test_cases:[item],steps_by_test_case:{1:steps}};
    if(p==='/api/v1/test-cases/1' || p==='/api/v1/test-cases/1/steps') {
     if(req.method()==='PATCH') {
      writes.push(req.postDataJSON());
      if(p.endsWith('/steps')) {if(failSteps){failSteps=false;return route.fulfill({status:503,json:{error:'暂时失败'}});} steps=req.postDataJSON().steps;}
      else Object.assign(item,req.postDataJSON());
     }
     if(req.method()==='DELETE') {writes.push('delete');if(failDelete){failDelete=false;return route.fulfill({status:503,json:{error:'删除失败'}});}item.status='deprecated';}
     data={test_case:item,steps};
    }
    return route.fulfill({json:data});
   }
   const file=path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
   await route.fulfill({path:file});
  });
  await page.goto('http://review.test/');await page.waitForLoadState('networkidle');
  await page.locator('.rail-item[data-tab-shortcut="testcase-review"]').click();
  await page.locator('[data-review-case-edit="1"]').click();
  const dialog=page.locator('#reviewCaseEditDialog');await dialog.waitFor();
  assert.deepEqual(await dialog.locator('thead th').allTextContents(),['字段','当前内容','修改内容']);
  assert.deepEqual(await dialog.locator('tbody th').allTextContents(),['模块','测试点','等级','前置条件','操作步骤','预期结果','备注']);
  assert.equal(await dialog.locator('[data-add-step], [data-remove-step], [data-step-number]').count(),0);
  assert.equal(await dialog.locator('[data-action]').count(),steps.length);
  assert.equal(await dialog.locator('[data-expected]').count(),steps.length);
  const priority=dialog.getByRole('button',{name:'修改等级',exact:true});
  const remark=dialog.getByRole('textbox',{name:'修改备注',exact:true});
  const remarkBackground = () => remark.evaluate(el => getComputedStyle(el.closest('td')).backgroundColor);
  const initialRemarkBackground = await remarkBackground();
  assert.equal(await dialog.locator('select').count(),1);
  assert.deepEqual(await dialog.locator('select option').allTextContents(),['P0','P1','P2']);
  await priority.waitFor();
  const appearance=await dialog.evaluate(el=>{
   const styles=[...el.querySelectorAll('.review-case-edit-table th,.review-case-edit-table td')].map(node=>getComputedStyle(node));
   const pair=name=>{const select=el.querySelector(`select[name="${name}"]`);const row=select.closest('tr');return [row.querySelector('.review-case-badge'),row.querySelector('.compact-dropdown__trigger-label')].map(node=>getComputedStyle(node).backgroundColor);};
   return {fontSizes:styles.map(style=>style.fontSize),alignments:styles.map(style=>style.verticalAlign),priority:pair('priority')};
  });
  assert(appearance.fontSizes.every(size=>size==='14px'));
  assert(appearance.alignments.every(value=>value==='middle'));
  const listPriority = page.locator('#caseReviewRows .review-case-badge');
  assert.equal(await listPriority.innerText(), 'P1');
  assert.equal(await listPriority.evaluate(el => getComputedStyle(el).backgroundColor), appearance.priority[0]);
  assert.equal(appearance.priority[0],appearance.priority[1]);
  assert.notEqual(appearance.priority[0],'rgba(0, 0, 0, 0)');
  assert.equal(await priority.locator('.compact-dropdown__chevron').isVisible(),true);
  await priority.click();
  await dialog.locator('.compact-dropdown__menu:visible').getByRole('option',{name:'P0',exact:true}).click();
  assert.equal(await dialog.locator('[name=priority]').inputValue(),'P0');
  await priority.press('ArrowDown');
  await page.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(),true);
  assert.equal(await priority.getAttribute('aria-expanded'),'false');
  assert.equal(await remark.inputValue(),'功能');
  await remark.fill('仅首次进入时验证');
  await dialog.getByRole('textbox',{name:'修改模块',exact:true}).fill('自定义模块');
  assert(await dialog.locator('.review-case-existing-values li').evaluateAll(items=>items.every(li=>getComputedStyle(li,'::before').content==='none')));
  const assertAlignment=async()=>{
   const rows=await dialog.locator('tbody tr').evaluateAll(rows=>rows.map(row=>{const cells=[...row.cells].map(cell=>cell.getBoundingClientRect());return {aligned:cells.every(cell=>Math.abs(cell.y-cells[0].y)<1&&Math.abs(cell.height-cells[0].height)<1),count:cells.length,label:row.cells[0].textContent,positions:cells.map(cell=>({y:cell.y,h:cell.height}))};}));
   if(!rows.every(row=>row.aligned))console.log(JSON.stringify(rows.filter(row=>!row.aligned)));
   assert(rows.every(row=>row.aligned&&row.count===3),'original and editor must share the same row');
  };
  await assertAlignment();
  const assertTextCentered=async()=>{
   const measurements=await dialog.locator('textarea').evaluateAll(inputs=>inputs.map(input=>{
    const style=getComputedStyle(input),probe=document.createElement('div');
    Object.assign(probe.style,{position:'fixed',left:'-10000px',top:'0',width:`${input.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)}px`,fontFamily:style.fontFamily,fontSize:style.fontSize,fontWeight:style.fontWeight,lineHeight:style.lineHeight,letterSpacing:style.letterSpacing,whiteSpace:'pre-wrap',overflowWrap:'break-word',wordBreak:style.wordBreak});
    probe.textContent=(input.value||'\u00a0')+(input.value.endsWith('\n')?'\u200b':'');document.body.append(probe);
    const textHeight=probe.getBoundingClientRect().height;probe.remove();
    const top=parseFloat(style.paddingTop),bottom=input.clientHeight-top-textHeight;
    return {field:input.getAttribute('aria-label'),top,bottom,clipped:input.scrollHeight>input.clientHeight+1};
   }));
   assert(measurements.every(item=>Math.abs(item.top-item.bottom)<=1.5&&!item.clipped),JSON.stringify(measurements));
  };
  const precondition=dialog.locator('[name=precondition]');
  const originalPrecondition=await precondition.inputValue();
  await precondition.fill('用户已登录系统，拥有季度模块的相应权限');
  const singleLineHeight=await precondition.evaluate(el=>el.getBoundingClientRect().height);
  assert(singleLineHeight<=40,'single-line preconditions should use the compact editor height');
  await precondition.fill('条件一\n条件二\n条件三');
  assert(await precondition.evaluate(el=>el.getBoundingClientRect().height)>singleLineHeight,'multiline content should grow');
  await precondition.fill('用户已登录系统，拥有季度模块的相应权限');
  assert.equal(await precondition.evaluate(el=>el.getBoundingClientRect().height),singleLineHeight,'deleting extra lines should shrink the editor');
  await assertTextCentered();
  await dialog.screenshot({path:'.cache/review-edit-text-centered.png'});
  await precondition.evaluate(el=>el.style.height='140px');
  await page.waitForFunction(()=>parseFloat(getComputedStyle(document.querySelector('#reviewCaseEditDialog [name=precondition]')).paddingTop)>40);
  await assertTextCentered();
  await precondition.evaluate(el=>el.style.height='64px');
  await page.waitForFunction(()=>parseFloat(getComputedStyle(document.querySelector('#reviewCaseEditDialog [name=precondition]')).paddingTop)<30);
  await precondition.fill(originalPrecondition);
  await assertTextCentered();
  await dialog.locator('[name=title]').fill('更新后用例');
  await dialog.locator('[data-action]').first().fill('更新步骤');
  await dialog.locator('[data-action]').nth(1).fill('临时修改');
  await dialog.locator('[data-action]').nth(1).fill('2.原步骤二');
  await dialog.locator('[data-expected]').first().fill('更正后的结果\n保留多行内容');
  assert.equal(await dialog.locator('[name=title]').locator('..').locator('..').locator('.review-case-original-value').innerText(),'绩效计算规则校验');
  assert.equal(await remarkBackground(), initialRemarkBackground);
  assert.equal(await dialog.locator('.review-case-original-value li').first().innerText(),'进入绩效模块，选择当前季度并打开绩效计算页面。');
  assert.equal(await dialog.locator('.review-case-original-value li').nth(1).innerText(),'2.原步骤二');
  await assertAlignment();
  await dialog.locator('section').evaluate(el=>el.scrollTop=0);
  await page.screenshot({path:'.cache/review-edit-dialog.png'});
  await page.setViewportSize({width:1800,height:600});
  await dialog.locator('section').evaluate(el=>el.scrollTop=el.scrollHeight);
  const scrollState=await dialog.evaluate(el=>{const section=el.querySelector('section'),heading=el.querySelector('thead th').getBoundingClientRect(),footer=el.querySelector('footer').getBoundingClientRect();return {scrolled:section.scrollTop>0,headingVisible:heading.top>=section.getBoundingClientRect().top-1,footerVisible:footer.bottom<=innerHeight,extraScrollers:[...section.querySelectorAll('*')].filter(node=>['auto','scroll'].includes(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight).length};});
  assert(scrollState.scrolled&&scrollState.headingVisible&&scrollState.footerVisible);assert.equal(scrollState.extraScrollers,0);
  await page.setViewportSize({width:390,height:844});
  await dialog.locator('section').evaluate(el=>el.scrollTop=0);
  await assertAlignment();
  await assertTextCentered();
  assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.querySelector('section').scrollWidth<=el.querySelector('section').clientWidth+1));
  assert(await dialog.locator('[name=precondition]').evaluate(el=>el.scrollHeight<=el.clientHeight+1),'long text must expand within its comparison row');
  await page.screenshot({path:'.cache/review-edit-dialog-mobile.png'});
  await page.setViewportSize({width:1800,height:1100});
  await dialog.locator('[type=submit]').click();
  await dialog.locator('[data-result]').filter({hasText:'基本信息已保存'}).waitFor();
  await dialog.locator('[type=submit]').click();await dialog.waitFor({state:'detached'});
  assert.equal(item.title,'更新后用例');assert.equal(item.module_id,0);assert.equal(item.import_module,'自定义模块');assert.equal(item.version_id,2);assert.equal(item.assignee_id,1);assert.equal(item.status,'pending_review');assert.equal(steps.length,2);
  assert.equal(item.priority,'P0');assert.equal(item.case_type,'functional');assert.equal(item.remark,'仅首次进入时验证');
  assert.equal(await listPriority.innerText(), 'P0');
  assert.notEqual(await listPriority.evaluate(el => getComputedStyle(el).backgroundColor), appearance.priority[0]);
  assert.match(await page.locator('#caseReviewRows').innerText(),/仅首次进入时验证/);
  assert.deepEqual(steps.map(step=>[step.step_order,step.action,step.expected_result]),[[1,'更新步骤','更正后的结果\n保留多行内容'],[2,'2.原步骤二','原结果二']]);
  assert.match(await page.locator('#caseReviewRows').innerText(),/2.原步骤二/);
  await page.locator('[data-review-case-edit="1"]').click();
  await remark.fill('');
  assert.equal(await remarkBackground(), initialRemarkBackground);
  await dialog.locator('[type=submit]').click();
  await dialog.waitFor({state:'detached'});
  assert.equal(item.remark, '');
  await page.locator('[data-review-case-edit="1"]').click();
  assert.equal(await remark.inputValue(), '');
  await dialog.locator('[data-close]').first().click();
  await page.locator('[data-review-case-delete="1"]').click();
  assert(await page.locator('#reviewCaseDeleteDialog [data-close]').evaluate(el => el === document.activeElement));
  assert.equal(await page.locator('#reviewCaseDeleteDialog button.modal-btn-danger').textContent(),'删除用例');
  await page.keyboard.press('Enter');assert(!writes.includes('delete'));
  await page.locator('[data-review-case-delete="1"]').click();
  await page.locator('#reviewCaseDeleteDialog [type=submit]').click();
  await page.locator('#reviewCaseDeleteDialog [data-result]').filter({hasText:'删除失败'}).waitFor();
  assert.equal(await page.locator('[data-review-case-delete="1"]').count(),1);
  await page.locator('#reviewCaseDeleteDialog [type=submit]').click();
  await page.locator('#reviewCaseDeleteDialog').waitFor({state:'detached'});
  assert.equal(await page.locator('[data-review-case-delete="1"]').count(),0);
  assert.match(await page.locator('#caseReviewRows').innerText(),/暂无待评审用例/);
  assert.equal(await page.locator('#pendingReviewList button').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS correction uses existing list fields, preserves step count and multiline pairing, save/retry, metadata and delete flow');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
