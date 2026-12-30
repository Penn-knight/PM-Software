const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'chrome',headless:true});
  try{
    const page=await browser.newPage({timezoneId:'Asia/Shanghai'}),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://date.test/**',route=>{
      const {pathname}=new URL(route.request().url());
      if(pathname==='/')return route.fulfill({contentType:'text/html',body:'<meta charset=utf-8><link rel="stylesheet" href="/document-office.css"><main style="height:95vh"></main>'});
      return route.fulfill({path:path.join(__dirname,'..',pathname)});
    });
    await page.goto('https://date.test/');
    await page.clock.install({time:new Date('2026-11-26T20:44:00+08:00')});
    await page.evaluate(async()=>{
      const {createWordEditor}=await import('/document-word.js');
      window.calls=[];window.remindAt=null;window.mount=async(content,readOnly=false,server=true)=>{
        window.editor?.destroy();
        const teamContext=server?{projectID:7,documentID:42,accountID:1,
          commitDocument:async()=>{calls.push('save');return true;},
          request:async(path,opts)=>{
            if(!path.includes('/reminders/'))return {};
            calls.push([opts.method || 'GET',path,opts.body]);
            if(!opts.method && window.delayRead)await new Promise(resolve=>window.finishRead=resolve);
            if(opts.method==='PUT')remindAt=opts.body.remind_at;
            if(opts.method==='DELETE')remindAt=null;
            return {remind_at:remindAt};
          }}:{};
        window.editor=await createWordEditor({root:document.querySelector('main'),content,readOnly,author:'测试员',teamContext,onChange(){}});
      };
      await mount({html:'<p><br></p>'});
    });
    const body=page.getByRole('textbox',{name:'文档正文'}),chip=body.locator('span[data-word-date]'),panel=page.getByRole('dialog',{name:'日期提醒'});
    const outside=async()=>{await page.mouse.click(2,2);await panel.waitFor({state:'hidden'});await page.evaluate(()=>editor.flushReminders());};
    const insert=async()=>{
      await body.locator('p').click();await page.keyboard.type('/');await page.keyboard.insertText('日期提醒');await page.keyboard.press('Enter');
      await panel.waitFor();
    };
    await insert();
    await page.keyboard.press('Escape');
    assert.equal(await panel.isVisible(),false);assert.equal(await chip.count(),0);
    assert.deepEqual(await page.evaluate(()=>calls),[]);
    await insert();
    assert.equal(await panel.locator('[aria-pressed=true]').getAttribute('data-day'),'2026-11-27');
    assert.deepEqual(await panel.locator('.word-date-grid small').allTextContents(),Array.from('日一二三四五六'));
    assert.equal(await panel.getByLabel('时间',{exact:true}).inputValue(),'20:30');assert.equal(await panel.getByLabel('设置时间').isChecked(),true);
    assert.equal(await panel.getByLabel('提醒',{exact:true}).isChecked(),true);
    assert.deepEqual(await panel.getByLabel('提醒时机').locator('option').allTextContents(),['事件发生时','提前 5 分钟','提前 15 分钟','提前 30 分钟','提前 1 小时','提前 2 小时','提前 1 天','提前 2 天','提前 1 周']);
    assert.equal(await panel.locator('.word-date-recipient').innerText(),'提醒：测试员');
    await panel.getByLabel('下个月').click();await panel.getByRole('button',{name:'2026-12-01',exact:true}).click();
    await panel.getByLabel('时间',{exact:true}).fill('09:30');
    await panel.getByLabel('提醒时机').selectOption('15');
    await page.mouse.click(2,2,{button:'right'});
    assert.equal(await panel.isVisible(),true);assert.equal(await chip.count(),0);
    assert.deepEqual(await page.evaluate(()=>calls),[]);
    await outside();
    assert.equal(await body.locator(':scope > p > span[data-word-date]').count(),1);
    assert.equal(await page.evaluate(()=>remindAt),'2026-12-01T01:15:00.000Z');
    assert.deepEqual(await page.evaluate(()=>calls.map(c=>Array.isArray(c)?c[0]:c)),['save','PUT']);
    assert.match(await page.evaluate(()=>calls[1][1]),/^\/api\/v1\/projects\/7\/documents\/42\/reminders\/[a-f0-9]{32}$/);
    const saved=await page.evaluate(()=>editor.getContent());
    assert.equal(await chip.innerText(),'12月1日 09:30');
    await chip.click();
    await panel.getByRole('button',{name:'2026-12-02',exact:true}).click();
    await panel.getByLabel('时间',{exact:true}).fill('10:00');
    await panel.getByLabel('提醒',{exact:true}).uncheck();
    assert.equal(await chip.innerText(),'12月1日 09:30');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>calls.length),2);
    assert.equal(await page.evaluate(()=>editor.getContent().html),saved.html);
    await chip.click();
    assert.equal(await panel.getByLabel('提醒',{exact:true}).isChecked(),true);
    await panel.getByLabel('提醒',{exact:true}).uncheck();
    assert.equal(await page.evaluate(()=>calls.length),2);
    await outside();assert.equal(await page.evaluate(()=>remindAt),null);
    assert.equal(await page.evaluate(()=>editor.getContent().html),saved.html);
    await chip.click();
    const readFile=async()=>{const pending=page.waitForEvent('download');await panel.getByRole('button',{name:'添加到日历'}).click();return fs.readFile(await (await pending).path(),'utf8');};
    assert.doesNotMatch(await readFile(),/VALARM/);
    await panel.getByLabel('提醒',{exact:true}).check();assert.match(await readFile(),/TRIGGER;VALUE=DATE-TIME:20261201T011500Z/);
    await panel.getByLabel('设置时间').uncheck();
    assert.deepEqual(await panel.getByLabel('提醒时机').locator('option').allTextContents(),['当天 (09:00)','提前 1 天 (09:00)','提前 2 天 (09:00)','提前 1 周 (09:00)']);
    assert.equal(await chip.innerText(),'12月1日 09:30');
    await panel.getByLabel('提醒时机').selectOption('1440');
    const allDayCalendar=await readFile();assert.match(allDayCalendar,/DTSTART;VALUE=DATE:20261201/);assert.match(allDayCalendar,/TRIGGER;VALUE=DATE-TIME:20261130T010000Z/);
    assert.equal(await page.evaluate(()=>remindAt),null);
    await outside();assert.equal(await page.evaluate(()=>remindAt),'2026-11-30T01:00:00.000Z');
    assert.equal(await chip.innerText(),'12月1日');
    const content=await page.evaluate(async()=>{
      const {importDocumentDocx}=await import('/document-docx-import.js');
      return importDocumentDocx(await editor.exportFile(editor.getContent()));
    });
    assert.match(content.html,/data-word-date=/);
    await page.evaluate(async value=>{calls.length=0;await mount(value,true);},content);await chip.click();
    assert.equal(await panel.getByLabel('设置时间').isDisabled(),true);
    assert.equal(await panel.getByLabel('提醒时机').inputValue(),'1440');
    await page.waitForFunction(()=>calls.some(call=>Array.isArray(call) && call[0]==='GET'));
    assert.equal(await page.evaluate(()=>calls.some(call=>Array.isArray(call) && call[0]==='PUT')),false);
    const before=await page.evaluate(()=>editor.getContent().html);
    await panel.getByLabel('提醒',{exact:true}).uncheck();
    assert.equal(await page.evaluate(()=>remindAt),'2026-11-30T01:00:00.000Z');
    await outside();assert.equal(await page.evaluate(()=>remindAt),null);
    assert.equal(await page.evaluate(()=>editor.getContent().html),before);
    await page.evaluate(async value=>{calls.length=0;window.delayRead=true;remindAt='2026-11-30T01:00:00.000Z';await mount(value);},content);
    await chip.click();
    await panel.getByRole('button',{name:'2026-12-02',exact:true}).click();
    await page.mouse.click(2,2);
    assert.equal(await chip.innerText(),'12月2日');
    assert.equal(await page.evaluate(()=>calls.length),1);
    await page.evaluate(async()=>{finishRead();await editor.flushReminders();window.delayRead=false;});
    assert.equal(await page.evaluate(()=>remindAt),'2026-12-01T01:00:00.000Z');
    assert.deepEqual(await page.evaluate(async()=>{
      const {dateReminderInstant,dateReminderTrigger,parseDateReminder}=await import('/document-word-date-reminder.js');
      const value={...JSON.parse(document.querySelector('[data-word-date]').dataset.wordDate),zone:'Europe/Berlin',withTime:true,time:'02:30'};
      const allDay={...value,withTime:false,offset:1440};
      return [new Date(dateReminderInstant({...value,day:'2026-10-25'})).toISOString(),parseDateReminder({...value,day:'2026-03-29'}),
        new Date(dateReminderTrigger({...allDay,day:'2026-03-29'})).toISOString(),new Date(dateReminderTrigger({...allDay,day:'2026-10-25'})).toISOString(),
        parseDateReminder({...allDay,offset:15}).offset];
    }),['2026-10-25T00:30:00.000Z',null,'2026-03-28T08:00:00.000Z','2026-10-24T07:00:00.000Z',0]);
    await page.evaluate(async()=>{
      const {dateReminderNode}=await import('/document-word-date-reminder.js');
      const value=JSON.parse(document.querySelector('[data-word-date]').dataset.wordDate);
      await mount({html:'<p>'+dateReminderNode({...value,day:'2026-11-26',time:'21:00',withTime:true,offset:0,reminder:true}).outerHTML+'</p>'},false,false);
    });
    await chip.click();
    await panel.getByLabel('提醒',{exact:true}).uncheck();
    await panel.getByRole('button',{name:'关闭'}).click();
    assert.equal(await chip.evaluate(node=>JSON.parse(node.dataset.wordDate).reminder),true);
    await chip.click();
    await panel.getByLabel('时间',{exact:true}).evaluate(input=>{input.focus();input.value='20:45';});
    assert.equal(await chip.innerText(),'今天 21:00');
    await outside();
    assert.equal(await chip.innerText(),'今天 20:45');
    await page.clock.fastForward(61000);await page.getByRole('status').getByText(/日期提醒 · 今天 20:45/).waitFor({timeout:2500});
    assert.deepEqual(errors,[]);console.log('PASS outside commit, Escape/close discard, calendar, personal subscription, delayed GET, read-only, timed/all-day presets, alarm export, Word round-trip, DST and local delivery.');
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
