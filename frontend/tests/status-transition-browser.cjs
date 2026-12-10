const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

async function checkEditor(browser, target) {
  const page = await browser.newPage();
  const user = {id:1, username:'owner', company_role:'admin', status:'active'};
  const other = {id:2, username:'reviewer', display_name:'测试成员', company_role:'member', status:'active'};
  const grants = {'field:update':true, 'task:assign':true, 'bug:assign':true};
  const item = {id:101, project_id:1, title:'状态流转测试', status:'new', priority:'P2', assignee_id:1, created_by:1};
  const project = {id:1, name:'测试项目', owner_id:1, permission_actor_id:1, effective_permissions:grants};
  const changes = [], comments = [], errors = [];
  let rejectComment = true;
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(({target,user}) => {
    Object.assign(localStorage, {token:'fixture',user:JSON.stringify(user),activeView:target+'s',activeProjectId:'1'});
  }, {target,user});
  await page.route('https://**', route => route.abort());
  await page.route('http://transition.test/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/')) {
      const resource = '/api/v1/'+target+'s/101';
      if (route.request().method()==='PATCH' && url.pathname===resource+(target==='task'?'/fields':'/status')) {
        const body = route.request().postDataJSON();
        changes.push(body);
        Object.assign(item, body);
        return route.fulfill({json:{[target]:item}});
      }
      if (url.pathname===resource+'/comments' && route.request().method()==='POST') {
        if (rejectComment) {
          rejectComment = false;
          return route.fulfill({status:503,json:{error:'评论服务暂时不可用'}});
        }
        comments.push(route.request().postDataJSON());
        return route.fulfill({json:{comment:{id:1}}});
      }
      if (url.pathname===resource) return route.fulfill({json:{[target]:item,attachments:[],comments:[],subtasks:[]}});
      return route.fulfill({json:{user,token:'fixture',projects:[project],users:[user,other],members:[user,other].map(u=>({...u,user_id:u.id,project_id:1})),
        matrix:{version:1,grants:{}},effective_permissions:grants,tasks:[item],bugs:[item],task_lists:[],bug_lists:[],task_groups:[],bug_groups:[],permissions:[],versions:[],modules:[],notifications:[],task_custom_fields:[],field_configurations:[]}});
    }
    const file = path.join(process.cwd(),'frontend',url.pathname==='/'?'index.html':url.pathname);
    const types = {'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'};
    return route.fulfill({body:fs.readFileSync(file),contentType:types[path.extname(file)] || 'application/octet-stream'});
  });
  await page.goto('http://transition.test/');
  const trigger = page.locator(`#${target}Rows [data-${target}-inline-field="status"]`).first();
  const panel = page.getByRole('dialog',{name:'更改状态'});
  await trigger.click();
  const dialogState = await panel.evaluate(dialog => {
    const backdrop = getComputedStyle(dialog, '::backdrop');
    return {
      color: backdrop.backgroundColor,
      filter: backdrop.backdropFilter,
      modal: dialog.matches(':modal'),
      focusInside: dialog.contains(document.activeElement),
    };
  });
  assert.deepEqual(dialogState, {
    color:'rgba(0, 0, 0, 0)', filter:'none', modal:true, focusInside:true,
  }, target + ' status picker');
  const buttonSizes = await panel.locator('footer button').evaluateAll(buttons =>
    buttons.map(button => [button.offsetWidth, button.offsetHeight, getComputedStyle(button).borderRadius])
  );
  const theme = await panel.evaluate(dialog => {
    const style = getComputedStyle(dialog);
    return ['--ui-button-radius', '--ui-radius-dialog', '--ui-radius-control'].map(key => style.getPropertyValue(key).trim());
  });
  assert(buttonSizes.every(([width, height, radius]) => width >= 54 && height === 28 && radius === theme[0]));
  const radii = await panel.evaluate(dialog =>
    [dialog, ...dialog.querySelectorAll('.transition-states label:first-of-type .transition-tag, .transition-owner, textarea')]
      .map(element => getComputedStyle(element).borderTopLeftRadius)
  );
  const badgeRadius = await trigger.locator('span').last().evaluate(badge => getComputedStyle(badge).borderTopLeftRadius);
  assert.deepEqual(radii, [theme[1], badgeRadius, theme[2], theme[2]]);
  const choices = await panel.locator('.transition-tag').evaluateAll(labels =>
    labels.map(label => {
      const {width, height} = label.getBoundingClientRect();
      return {width, height, text:label.textContent};
    })
  );
  const expectedSizes = await trigger.locator('span').last().evaluate((badge, texts) => {
    const sample = badge.cloneNode(false);
    badge.after(sample);
    const sizes = texts.map(text => {
      sample.textContent = text;
      const {width, height} = sample.getBoundingClientRect();
      return {width, height, text};
    });
    sample.remove();
    return sizes;
  }, choices.map(choice => choice.text));
  assert.deepEqual(choices, expectedSizes);
  const checked = panel.locator('label:has(input:checked)');
  const marks = panel.locator('.transition-check:visible');
  const markInset = () => marks.evaluate(mark =>
    mark.closest('fieldset').getBoundingClientRect().right - mark.getBoundingClientRect().right
  );
  const expectedInset = await marks.evaluate(mark => {
    const field = getComputedStyle(mark.closest('fieldset'));
    return parseFloat(field.borderRightWidth) + parseFloat(field.paddingRight) + parseFloat(getComputedStyle(mark.closest('label')).paddingRight);
  });
  assert.equal(await markInset(), expectedInset);
  assert.equal(await marks.count(), 1);
  assert.equal(await marks.textContent(), '');
  assert.match(await marks.evaluate(el => getComputedStyle(el).maskImage), /image\/svg/);
  assert.equal(await panel.locator('fieldset').evaluate(el => getComputedStyle(el).rowGap), '8px');
  assert.equal(await checked.locator('.transition-check').isVisible(), true);
  assert.doesNotMatch(await panel.locator('fieldset').innerText(), /当前/);
  const background = el => getComputedStyle(el).backgroundColor;
  assert.equal(await checked.locator('.transition-tag').evaluate(background), await trigger.locator('span').last().evaluate(background));
  const owner = panel.getByRole('button',{name:'负责人',exact:true});
  const reviewer = panel.getByRole('option',{name:'测试成员'});
  await owner.click();
  await panel.getByRole('searchbox',{name:'搜索负责人'}).fill('测试');
  assert.equal(await reviewer.locator('.global-assignee-picker__avatar').isVisible(), true);
  await reviewer.click();
  assert.match(await owner.textContent(), /测试成员/);
  assert.equal(await owner.locator('.global-assignee-trigger__avatar').isVisible(), true);
  const next = panel.locator('input[name=status]:not(:checked):enabled').first();
  const value = await next.inputValue();
  await next.locator('..').click();
  assert.equal(await markInset(), expectedInset);
  assert.equal(await marks.count(), 1);
  assert.equal(await checked.locator('input').inputValue(), value);
  assert.equal(await checked.locator('.transition-check').isVisible(), true);
  await panel.getByRole('button',{name:'取消'}).click();
  assert.deepEqual(changes,[]);
  await trigger.click();
  assert.match(await owner.textContent(), /owner/);
  await owner.click();
  await page.keyboard.press('Escape');
  assert.equal(await owner.getAttribute('aria-expanded'), 'false');
  await panel.locator(`input[value="${value}"]`).locator('..').click();
  await owner.click();
  await reviewer.click();
  await panel.getByLabel('评论').fill('交给测试成员');
  await page.mouse.click(1, 1);
  await panel.getByRole('alert').waitFor();
  assert.match(await panel.getByRole('alert').innerText(), /字段已保存，评论未提交/);
  assert.equal(await panel.getByLabel('负责人').isDisabled(), true);
  assert.equal(await panel.getByLabel('评论').inputValue(), '交给测试成员');
  await panel.getByRole('button',{name:'更新状态'}).click();
  await panel.waitFor({state:'detached'});
  assert.deepEqual(changes,[{status:value,assignee_id:2}]);
  assert.deepEqual(comments,[{content:'交给测试成员'}]);
  await trigger.click();
  assert.match(await owner.textContent(), /测试成员/);
  assert.equal(await panel.locator('input:checked').inputValue(),value);
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'detached'});
  assert.equal(await trigger.evaluate(anchor => anchor === document.activeElement), true);
  assert.deepEqual(errors,[]);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    for (const target of ['task','bug']) {
      await checkEditor(browser,target);
      console.log('PASS',target);
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
