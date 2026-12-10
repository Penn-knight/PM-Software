const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1600,height:1100}}), errors = [], downloads = [];
    const user = {id:1,username:'admin',display_name:'操作成员',company_role:'admin',status:'active'};
    const task = {id:101,project_id:1,title:'任务附件',status:'new',priority:'P2',created_by:1,assignee_id:1};
    const bug = {...task,id:201,title:'缺陷附件',severity:'major'};
    const previousOwner = {id:4,username:'previous-owner',display_name:'原负责人王宁'};
    const nextOwner = {id:6,username:'next-owner',display_name:'新负责人赵云'};
    const grants = {'field:update':true}, attachment = (id,name,type) => ({id,file_name:name,content_type:type});
    const schedule = (field, start, end, remind) => JSON.stringify({field, start_at:start, end_at:end, remind_at:remind});
    const changes = [
      {action:'status_changed',old_value:'in_progress',new_value:'closed'},
      {action:'assignee_changed',old_value:String(previousOwner.id),new_value:String(nextOwner.id),old_value_label:previousOwner.display_name,new_value_label:nextOwner.display_name},
      {action:'start_date_changed',old_value:'2026-11-01',new_value:'2026-11-02'},
      {action:'due_date_changed',old_value:'2026-12-03',new_value:'2026-12-04'},
      ...['start_date','due_date'].map(field => ({action:'date_setting_changed',
        old_value:schedule(field,'2026-12-01T08:30:00+08:00','2026-12-10T18:00:00+08:00',field === 'due_date' ? '2026-12-08T09:00:00+08:00' : ''),
        new_value:schedule(field,'2026-12-02T08:30:00+08:00','2026-12-12T18:00:00+08:00',field === 'due_date' ? '2026-12-09T09:00:00+08:00' : '')})),
      {action:'status_changed',old_value:'',new_value:'in_progress'},
    ];
    const logs = kind => [
      {action:'attached',new_value:'截图.svg',attachment:attachment(11,'截图.svg','image/svg+xml')},
      {action:'attached',new_value:'复现步骤.txt',attachment:attachment(12,'复现步骤.txt','text/plain')},
      {action:'commented',new_value:'**评论说明**',comment_id:50,comment_attachments:[attachment(13,'评论.svg','image/svg+xml'),attachment(14,'日志.txt','text/plain')]},
      ...(kind === 'task' ? [{action:'comment_updated',old_value:'复测尚未开始',new_value:'复测已通过'}] : []),
      {action:'attached',new_value:'已删除<附件>.txt'},
      {action:'description_changed',old_value:'原说明',new_value:'<div data-pm-rich-text="1"><p><strong>修改后说明</strong></p></div>'},
      {action:'description_changed',old_value:'清空前说明',new_value:''},
      {action:'description_changed',old_value:'',new_value:''},
      ...changes,
    ].map((item,i)=>({id:i+1+(kind==='bug'?100:0),project_id:1,target_type:kind,target_id:kind==='task'?101:201,
      actor_id:user.id,actor:user,target_title:kind==='task'?task.title:bug.title,
      created_at:new Date(Date.UTC(2026,9,29,10)-i*60000).toISOString(),
      [kind]:kind==='task'?{...task,task_list_name:'测试清单'}:{...bug,project_name:'测试项目'},...item}));
    await page.addInitScript(user=>{
      localStorage.setItem('token','fixture');localStorage.setItem('user',JSON.stringify(user));
      localStorage.setItem('activeProjectId','1');localStorage.setItem('activeView','bugs');
    },user);
    await page.route('https://**',route=>route.abort());
    await page.route('http://activity-attachments.test/**',route=>{
      const url = new URL(route.request().url()), p = url.pathname;
      if(p.startsWith('/api/')) {
        if (p === '/api/v1/tasks/101') return route.fulfill({json:{task,comments:[],attachments:[],subtasks:[]}});
        if (p === '/api/v1/bugs/201') return route.fulfill({json:{bug,comments:[],attachments:[]}});
        const match = p.match(/\/attachments\/(\d+)\/download$/);
        if(match) {
          downloads.push(Number(match[1]));
          return route.fulfill({contentType:[11,13].includes(Number(match[1]))?'image/svg+xml':'text/plain',
            body:[11,13].includes(Number(match[1]))?'<svg xmlns="http://www.w3.org/2000/svg" width="180" height="60"><rect width="180" height="60" fill="#e9f1ff"/><text x="12" y="36" fill="#2b5aa8">Attachment preview</text></svg>':'file contents'});
        }
        return route.fulfill({json:{user,token:'fixture',users:[user,previousOwner,nextOwner],projects:[{id:1,name:'测试项目',owner_id:1,permission_actor_id:1,effective_permissions:grants}],
          members:[{user_id:1}],permissions:[],matrix:{version:1,grants:{}},effective_permissions:grants,
          tasks:[task],bugs:[bug],task_lists:[],task_groups:[],bug_lists:[],bug_groups:[],task_custom_fields:[],field_configurations:[],
          versions:[],modules:[],notifications:[],comments:[],attachments:[],test_cases:[],
          activity_logs:p.endsWith('/dashboard/activity')?[...logs('task'),...logs('bug')]:p.endsWith('/bug-activity-logs')?logs('bug'):p.endsWith('/task-activity-logs')?logs('task'):[]}});
      }
      const file = path.join(process.cwd(),'frontend',p==='/'?'index.html':p);
      return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});
    });
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto('http://activity-attachments.test/');
    async function expectChangeSummaries(timeline, kind) {
      const type = kind === 'task' ? '任务' : '缺陷';
      const title = kind === 'task' ? task.title : bug.title;
      const copies = timeline.locator('.task-activity-copy').filter({has:page.getByRole('button',{name:title,exact:true})});
      assert.equal(await copies.count(), logs(kind).length, 'every ' + type + ' event has a working title control');
      const moduleColor = await page.locator(`.rail-item[data-view="${kind}s"] .rail-symbol`).evaluate(icon => getComputedStyle(icon).color);
      const rows = await copies.evaluateAll(copies => copies.map(copy => {
        const heading = copy.children[0], detail = copy.children[1];
        const label = heading?.querySelector('.task-activity-title-label');
        const link = heading?.querySelector('.task-activity-task-link');
        const badge = label?.getBoundingClientRect(), title = link?.getBoundingClientRect();
        const svg = label.querySelector('svg');
        const actorText = document.createTreeWalker(detail, NodeFilter.SHOW_TEXT).nextNode();
        const firstLetter = document.createRange();
        firstLetter.setStart(actorText, 0);
        firstLetter.setEnd(actorText, 1);
        return {
          actorInset: firstLetter.getBoundingClientRect().left - svg.getBoundingClientRect().left,
          iconBackground: getComputedStyle(label).backgroundColor, iconStroke: getComputedStyle(svg).stroke,
          title:link?.innerText, label:label?.innerText?.trim() || '', hasIcon:!!label?.querySelector('svg'), detail:detail?.innerText || '',
          beside:!!(badge?.width && title?.width && label.checkVisibility({visibilityProperty:true,opacityProperty:true})
            && heading.firstElementChild===label && label.nextElementSibling===link && title.left>=badge.right-1 && title.left-badge.right<=10
            && Math.min(title.bottom,badge.bottom)>Math.max(title.top,badge.top)),
          separate:heading?.matches('p') && !detail.querySelector('.task-activity-task-link')
            && detail.getBoundingClientRect().top >= heading.getBoundingClientRect().bottom - 1,
        };
      }));
      for (const row of rows) {
        assert.equal(row.title,title, 'first line contains the object title');
        assert.equal(row.label,'');
        assert.ok(row.hasIcon, 'activity heading should show a UI icon instead of literal text');
        assert.ok(row.beside, 'the visible label must sit immediately left of the title link: ' + row.detail);
        assert.ok(row.separate, 'the detail line must sit below the title: ' + row.detail);
        assert.ok(Math.abs(row.actorInset) <= 1, 'second-line text must align with the icon: ' + row.detail);
        assert.equal(row.iconBackground, 'rgba(0, 0, 0, 0)', 'activity icon background must be transparent');
        assert.equal(row.iconStroke, moduleColor, type + ' activity icon must match its navigation icon');
        assert.ok(row.detail.startsWith(user.display_name) && !row.detail.includes(title), 'second line starts with the actor and does not repeat the title');
      }
      const lines = rows.map(row => row.detail);
      function changeLine(field, before, after) {
        const match = lines.find(line => line.includes(field) && line.includes(before) && line.includes(after));
        assert.ok(match, 'missing complete ' + type + ' change: ' + [field,before,after].join(' / ') + '\n' + lines.join('\n'));
        assert.ok(match.indexOf(before) < match.indexOf(after), 'old value must precede new value: ' + match);
        return match;
      }
      changeLine('状态','进行中','已关闭');
      if (kind === 'task') changeLine('评论','复测尚未开始','复测已通过');
      changeLine('负责人',previousOwner.display_name,nextOwner.display_name);
      assert.doesNotMatch(changeLine('开始','2026-11-01','2026-11-02'), /2026-12-0[34]/);
      assert.doesNotMatch(changeLine('截止','2026-12-03','2026-12-04'), /2026-11-0[12]/);
      const scheduled = changeLine('截止','2026-12-10','2026-12-12');
      assert.doesNotMatch(scheduled, /start_at|end_at|remind_at|2026-12-0[12]/);
      assert.match(scheduled, /提醒.*2026-12-08.*2026-12-09/s, 'the reminder is a separate change from the deadline');
      const startChange = changeLine('开始','2026-12-01','2026-12-02');
      assert.doesNotMatch(startChange, /2026-12-(10|12|08|09)/);
      assert.equal(startChange.match(/开始时间/g)?.length, 1, 'a single date change names its field once');
      const historical = lines.find(line => line.includes('状态') && line.includes('进行中') && !line.includes('已关闭'));
      assert.ok(historical, 'historical status still identifies the actor, object, field and known new value');
      assert.match(historical, /原值未记录/, 'the visible change sentence explicitly identifies a missing prior status');
      assert.doesNotMatch(historical, /待开始|新建|已解决/, 'no inferred prior status');
    }
    const styles = [];
    for(const [kind,view] of [['bug','bugs'],['task','tasks'],['bug','bugs']]) {
      await page.locator(`.rail-item[data-view="${view}"]`).click();
      await page.locator(`[data-${kind}-center-filter="activity"]`).click();
      const timeline = page.locator(`#${kind}ActivityTimeline`);
      await timeline.locator('.task-activity-attachment-download').first().waitFor();
      await page.waitForFunction(id=>[...document.querySelectorAll(`#${id} [data-task-activity-image-preview]`)].length===2 && [...document.querySelectorAll(`#${id} [data-task-activity-image-preview]`)].every(img=>!img.hidden&&img.complete&&img.naturalWidth>0),`${kind}ActivityTimeline`);
      assert.equal(await timeline.locator('.task-activity-item').count(),logs(kind).length);
      await expectChangeSummaries(timeline,kind);
      assert.equal(await timeline.locator('.task-activity-description-change').count(),2);
      await timeline.locator('.task-activity-description-content strong').scrollIntoViewIfNeeded();
      assert.equal(await timeline.locator('.task-activity-description-content strong').innerText(),'修改后说明',await timeline.locator('.task-activity-description-change').first().evaluate(el=>el.outerHTML));
      assert.equal(await timeline.getByText('原说明',{exact:true}).count(),1);
      assert.equal(await timeline.getByText('-空-',{exact:true}).count(),1);
      assert.equal(await timeline.getByText('历史记录未保存修改内容',{exact:true}).count(),1);
      assert.equal(await timeline.locator('.task-activity-attachment-download').count(),4);
      assert.equal(await timeline.getByText('附件：已删除<附件>.txt',{exact:true}).count(),1);
      assert.equal(await timeline.locator('.task-activity-comment-attachments .task-activity-attachment').count(),2);
      assert.equal(await timeline.locator('附件').count(),0,'filename must be escaped');
      styles.push(await timeline.locator('.task-activity-attachment-download').first().evaluate(el=>{
        const s=getComputedStyle(el),parent=getComputedStyle(el.parentElement),image=getComputedStyle(el.parentElement.querySelector('img'));
        return {font:s.fontSize,family:s.fontFamily,color:s.color,lineHeight:s.lineHeight,padding:s.padding,margin:parent.marginTop,gap:parent.gap,imageWidth:image.width,imageHeight:image.height};
      }));
      const [download] = await Promise.all([page.waitForEvent('download'),timeline.getByText('附件：复现步骤.txt',{exact:true}).click()]);
      assert.equal(download.suggestedFilename(),'复现步骤.txt');
      const [commentDownload] = await Promise.all([page.waitForEvent('download'),timeline.getByText('附件：日志.txt',{exact:true}).click()]);
      assert.equal(commentDownload.suggestedFilename(),'日志.txt');
      assert.equal(await page.locator('.bug-detail-drawer.is-open,.task-detail-modern.is-open').count(),0);
      const assigneeChange = timeline.locator('.task-activity-copy').filter({hasText:previousOwner.display_name});
      await assigneeChange.locator('p:first-child').getByRole('button',{name:kind === 'task' ? task.title : bug.title,exact:true}).click();
      const drawer = page.locator('#' + kind + 'DetailDrawer.is-open');
      await drawer.waitFor();
      assert.ok((await drawer.innerText()).includes(kind === 'task' ? task.title : bug.title));
      await drawer.locator('[data-' + kind + '-detail-close]').first().click();
      await drawer.waitFor({state:'detached'});
    }
    assert.deepEqual(styles[0],styles[1],'task and defect attachment styles must match');
    assert.deepEqual(styles[0],styles[2],'returning to the defect timeline must keep previews');
    assert(downloads.includes(11)&&downloads.includes(13)&&downloads.includes(12)&&downloads.includes(14));
    if(process.env.ACTIVITY_SCREENSHOT) await page.locator('#bugActivityTimeline').screenshot({path:process.env.ACTIVITY_SCREENSHOT});
    await page.locator('.rail-item[data-view="dashboard"]').click();
    await page.locator('[data-dashboard-widget-tab="notifications"]').click();
    const projectTimeline = page.locator('#instrumentActivity');
    await projectTimeline.locator('.task-activity-description-change').first().waitFor();
    for (const kind of ['task','bug']) await expectChangeSummaries(projectTimeline,kind);
    assert.equal(await projectTimeline.locator('.task-activity-description-change').count(),4);
    assert.deepEqual(await projectTimeline.locator('.task-activity-description-content strong').allInnerTexts(),['修改后说明','修改后说明']);
    assert.equal(await projectTimeline.getByText('-空-',{exact:true}).count(),2);
    assert.equal(await projectTimeline.getByText('历史记录未保存修改内容',{exact:true}).count(),2);
    assert.deepEqual(errors,[]);
    console.log('PASS two-line project/task/defect activities, title navigation, field changes, rich descriptions and attachments');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
