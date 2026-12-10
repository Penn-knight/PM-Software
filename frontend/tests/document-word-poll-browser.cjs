const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1450,height:900}});
    await page.context().grantPermissions(['clipboard-read','clipboard-write'],{origin:'https://poll.test'});
    const errors=[];page.on('pageerror',e=>errors.push(String(e)));
    await page.route('https://poll.test/**',route=>{
      const name=new URL(route.request().url()).pathname;
      if(name==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><link rel=stylesheet href=/document-office.css><main></main>'});
      return route.fulfill({path:path.join(__dirname,'..',name)});
    });
    await page.goto('https://poll.test/');
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      const ballots=new Map();
      window.mount=async(content={html:'<p><br></p>'},readOnly=false,account='发起人')=>{
        window.editor?.destroy();window.saved=content;
        const teamContext={accountID:account==='发起人'?42:71,projectID:1,documentID:2,
          commitDocument:async()=>{window.saved=editor.getContent();return true;},
          request:async(url,options={})=>{
            if(!url.startsWith('/api/v1/projects/1/documents/2/polls/'))throw Error('wrong path');
            const key=url.split('/').pop(),def=saved.polls?.[key];
            if(!def)throw Object.assign(Error('未发布'),{status:404});
            if(!ballots.has(key))ballots.set(key,new Map());
            const votes=ballots.get(key);
            if(options.method==='PUT'){
              if(JSON.stringify(options.body.expected)!==JSON.stringify(def))throw Error('投票定义不一致');
              votes.set(account,options.body.choices);
            }
            const counts=Object.fromEntries(def.options.map(o=>[o.id,0]));
            for(const choice of votes.values())for(const id of choice)counts[id]++;
            return {counts,total:votes.size,mine:votes.get(account)||[],closed:def.closed,voters:def.anonymous?[]:
              [...votes].map(([name,choices])=>({name,choices}))};
          }
        };
        window.editor=await createWordEditor({root:document.querySelector('main'),content,readOnly,teamContext,onChange(){}});
      };
      await mount();
    });
    const body=page.getByRole('textbox',{name:'文档正文'}),poll=page.getByRole('group',{name:'投票'});
    const add=async()=>{
      await body.locator('p').first().hover();
      await page.getByRole('button',{name:'插入内容块'}).click();
      await page.getByRole('menu',{name:'插入内容',exact:true}).getByRole('menuitem',{name:'投票',exact:true}).click();
    };
    await add();
    await poll.getByText('投票尚未发布').waitFor();
    assert.equal(await poll.getByPlaceholder('请输入投票主题...').count(),1);
    assert.equal(await poll.getByPlaceholder('请输入选项').count(),2);
    assert.equal(await poll.getByRole('switch').count(),3);
    assert.equal(await poll.getByRole('switch',{checked:true}).count(),0);
    await poll.getByText('单选 · 实名').waitFor();
    await poll.getByRole('button',{name:'发布投票'}).click();await poll.getByText('请填写投票题目').waitFor();
    await poll.getByLabel('投票题目').fill('下次例会');
    await poll.getByRole('button',{name:'添加选项'}).click();
    await poll.getByLabel('选项 A',{exact:true}).fill('周一');
    await poll.getByLabel('选项 B',{exact:true}).fill('周三');
    await poll.getByLabel('选项 C',{exact:true}).fill('周五');
    await poll.getByRole('button',{name:'删除选项 C'}).click();
    await poll.getByRole('switch',{name:'多选'}).check();
    await poll.getByRole('switch',{name:'匿名投票'}).check();
    await poll.getByRole('switch',{name:'定时截止'}).check();
    const draft=await page.evaluate(()=>editor.getContent());
    assert.equal(draft.polls,undefined);assert.ok(!draft.html.includes('<input'));
    await page.evaluate(data=>mount(data),draft);
    assert.equal(await poll.getByLabel('选项 A',{exact:true}).inputValue(),'周一');
    assert.equal(await poll.getByRole('switch',{checked:true}).count(),3);
    await poll.getByRole('button',{name:'发布投票'}).click();
    await poll.getByText('0 人参与').waitFor();
    await poll.getByRole('button',{name:'编辑投票'}).click();
    await poll.getByLabel('投票题目').fill('改名后取消');
    assert.equal(await poll.getByLabel('选项 A',{exact:true}).isDisabled(),true);
    await poll.getByRole('button',{name:'取消',exact:true}).click();
    await poll.getByText('下次例会',{exact:true}).waitFor();
    await poll.getByRole('button',{name:'编辑投票'}).click();
    await poll.getByLabel('投票题目').fill('迭代评审时段');
    await poll.getByRole('button',{name:'完成编辑'}).click();await poll.getByText('迭代评审时段').waitFor();
    await poll.getByRole('checkbox',{name:/周一/}).check();
    await poll.getByRole('checkbox',{name:/周三/}).check();
    await poll.getByRole('button',{name:'投票',exact:true}).click();await poll.getByText('1 人参与').waitFor();
    assert.equal(await poll.getByText('1 票').count(),2);
    await page.evaluate(()=>mount(saved,true,'观察员'));
    await poll.getByText('1 人参与').waitFor();assert.equal(await poll.getByRole('checkbox',{checked:true}).count(),0);
    assert.equal(await poll.getByRole('button',{name:'编辑投票'}).count(),0);
    await poll.getByRole('checkbox',{name:/周一/}).check();
    await poll.getByRole('button',{name:'投票',exact:true}).click();await poll.getByText('2 人参与').waitFor();
    await poll.getByRole('checkbox',{name:/周一/}).uncheck();await poll.getByRole('checkbox',{name:/周三/}).check();
    await poll.getByRole('button',{name:'更新投票'}).click();
    await poll.getByText('2 票').waitFor();
    const clean=await page.evaluate(()=>editor.getContent());
    assert.doesNotMatch(JSON.stringify(clean),/观察员|发起人|"mine"|"voters"|人参与/);
    assert.equal(await poll.getByText('查看投票人').count(),0);
    await page.evaluate(async()=>{
      const blob=await editor.exportFile(editor.getContent());
      const {importDocumentDocx}=await import('/document-docx-import.js');
      const model=await importDocumentDocx(blob);
      await mount(model);window.saved=editor.getContent();
      window.dispatchEvent(new Event('focus'));
    });
    await poll.getByText('迭代评审时段',{exact:true}).waitFor();await poll.getByText('2 人参与').waitFor();
    await poll.getByRole('button',{name:'结束投票'}).click();
    await poll.getByText(/投票已截止/).waitFor();assert.equal(await poll.getByRole('checkbox').first().isDisabled(),true);
    const closed=await page.evaluate(()=>editor.getContent());
    assert.equal(Object.values(closed.polls)[0].closed,true);
    await page.evaluate(data=>mount(data),draft);
    await poll.getByRole('button',{name:'发布投票'}).click();
    await poll.getByText('0 人参与').waitFor();
    assert.notEqual(await page.evaluate(()=>Object.keys(saved.polls)[0]),Object.keys(closed.polls)[0]);
    await page.evaluate(()=>mount());
    await add();await poll.getByLabel('投票题目').fill('实名表决');
    await poll.getByLabel('选项 A',{exact:true}).fill('赞成');await poll.getByLabel('选项 B',{exact:true}).fill('反对');
    await poll.getByRole('button',{name:'发布投票'}).click();await poll.getByText('0 人参与').waitFor();
    await poll.getByRole('radio',{name:/赞成/}).check();await poll.getByRole('button',{name:'投票',exact:true}).click();
    await poll.getByText('查看投票人').click();await poll.getByText('发起人 · 赞成').waitFor();
    await poll.hover();await page.getByRole('button',{name:'段落操作',exact:true}).click();
    await page.getByRole('menuitem',{name:'复制',exact:true}).click();
    await page.waitForFunction(async()=>{
      const [item]=await navigator.clipboard.read();
      return item?.types.includes('text/html') && (await(await item.getType('text/html')).text()).includes('data-word-poll');
    });
    await body.locator('p').last().click();
    await page.keyboard.press('Control+v');
    await poll.nth(1).waitFor();
    const copies=await page.evaluate(()=>Object.keys(editor.getContent().polls));
    assert.equal(copies.length,2);assert.notEqual(copies[0],copies[1]);
    assert.deepEqual(errors,[]);
    console.log('投票草稿、发布、投票、编辑、权限和 DOCX 重开通过');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
