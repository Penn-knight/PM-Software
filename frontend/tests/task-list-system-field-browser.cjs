const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {withIsolatedApp} = require('./isolated-app.cjs');

async function verifyTaskListField(origin) {
  let token;
  async function post(path, data) {
    const response = await fetch(origin + '/api/v1/' + path, {
      method:'POST',
      headers:{'Content-Type':'application/json', ...(token && {Authorization:'Bearer ' + token})},
      body:JSON.stringify(data),
    });
    const result = await response.json();
    assert.ok(response.ok, path + ': ' + JSON.stringify(result));
    return result;
  }
  const login = await post('auth/login',{username:'alice',password:'alice123'});
  token = login.token;
  const createList = async (name,parent_id = 0) =>
    (await post('projects/1/task-lists',{name,parent_id})).task_list;
  const folder = await createList('版本计划');
  const first = await createList('客户端清单',folder.id);
  const second = await createList('联调清单',folder.id);
  const assigned = (await post('projects/1/tasks',{title:'有归属的任务',task_list_id:first.id})).task;
  const unassigned = (await post('projects/1/tasks',{title:'无归属的任务'})).task;

  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1680,height:950}});
    page.setDefaultTimeout(8000);
    await page.addInitScript(({token,user}) => {
      if (localStorage.getItem('token')) return;
      localStorage.setItem('token',token);
      localStorage.setItem('user',JSON.stringify(user));
      localStorage.setItem('activeProjectId','1');
      localStorage.setItem('activeView','tasks');
    },login);
    await page.goto(origin);
    const row = item => page.locator('#taskRows tr[data-task-id="' + item.id + '"]');
    const cell = item => row(item).locator('td[data-task-field-key="task-list"]');
    const dialog = page.getByRole('dialog',{name:'设置列表字段'});
    const field = dialog.locator('section').filter({has:page.getByRole('heading',{name:'基础字段'})})
      .getByRole('checkbox',{name:'所属清单',exact:true});
    async function openFields() {
      await page.locator('#taskFieldConfigButton').click();
      await page.getByRole('button',{name:'设置列表字段',exact:true}).click();
    }
    await row(assigned).waitFor();
    await openFields();
    await dialog.getByRole('button',{name:'字段设置',exact:true}).click();
    const manager = page.getByRole('dialog',{name:'字段设置'});
    const definition = manager.getByRole('row').filter({has:page.getByRole('cell',{name:'所属清单',exact:true})});
    assert.equal(await definition.getByRole('cell',{name:'是',exact:true}).count(),1);
    assert.equal(await definition.getByRole('button',{name:'删除所属清单'}).count(),0);
    await manager.getByRole('button',{name:'完成',exact:true}).click();
    await field.check();
    await dialog.getByRole('button',{name:'保存',exact:true}).click();
    await page.locator('#taskTable').getByRole('columnheader',{name:'所属清单'}).waitFor();
    await cell(assigned).getByText(first.name,{exact:true}).waitFor();
    await cell(unassigned).getByText('未指定',{exact:true}).waitFor();

    const listRow = id => page.locator('[data-task-list-row-id="' + id + '"]');
    if (!await listRow(first.id).isVisible()) await listRow(folder.id).locator('[data-task-list-toggle]').click();
    await listRow(first.id).hover();
    await listRow(first.id).locator('[data-task-list-more-button]').click();
    await listRow(first.id).getByRole('menuitem',{name:'重命名'}).click();
    const rename = listRow(first.id).getByRole('textbox');
    await rename.fill('客户端二期');
    await rename.press('Enter');
    await cell(assigned).getByText('客户端二期',{exact:true}).waitFor();

    await cell(unassigned).getByRole('button').click();
    const editor = cell(unassigned).locator('select');
    assert.deepEqual(await editor.locator('option:not([hidden])').allTextContents(),
      ['-空-', '客户端二期', second.name]);
    await page.getByRole('listbox').getByRole('option',{name:second.name,exact:true}).click();
    await cell(unassigned).getByRole('button',{name:second.name,exact:true}).waitFor();
    await page.reload();
    await cell(assigned).getByText('客户端二期',{exact:true}).waitFor();
    await cell(unassigned).getByText(second.name,{exact:true}).waitFor();
    await openFields();
    assert.equal(await field.isChecked(),true);
    await field.uncheck();
    await dialog.getByRole('button',{name:'保存',exact:true}).click();
    await dialog.waitFor({state:'detached'});
    await page.reload();
    await row(assigned).waitFor();
    assert.equal(await cell(assigned).isVisible(),false);
    console.log('PASS Chrome: task list field selection, live list names, reassignment and saved visibility.');
  } finally { await browser.close(); }
}

withIsolatedApp(verifyTaskListField).catch(error => { console.error(error); process.exitCode = 1; });
