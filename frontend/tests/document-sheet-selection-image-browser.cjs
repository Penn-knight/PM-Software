const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    for(const mode of ['http','secure','denied']){
      const origin=(mode==='http'?'http':'https')+'://sheet-image.test';
      const page=await browser.newPage({viewport:{width:1250,height:700},acceptDownloads:true});
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();
        if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><main style="height:650px"></main>'});
        return route.fulfill({path:path.join(__dirname,'..',url.pathname)});
      });
      await page.goto(origin);
      await page.evaluate(async mode=>{
        if(mode!=='http'){
          // Exercise the actual ClipboardItem PNG conversion without touching the user's OS clipboard.
          Object.defineProperty(navigator,'clipboard',{value:{write:async items=>{
            if(mode==='denied')throw new DOMException('clipboard disabled','NotAllowedError');
            if(!(items[0] instanceof ClipboardItem))throw Error('browser ClipboardItem expected');
            window.copied=await items[0].getType('image/png');
          }},configurable:true});
        }
        const {createSpreadsheetEditor}=await import('/document-spreadsheet.js');
        window.changes=0;
        window.book=await createSpreadsheetEditor({root:document.querySelector('main'),readOnly:mode!=='http',onChange:()=>changes++});
        const m=book.getContent(),s=m.sheets[m.order[0]],p=document.createElement('canvas');
        p.width=12;p.height=12;const ink=p.getContext('2d');ink.fillStyle='#d22031';ink.fillRect(0,0,12,12);
        s.cells={A1:{t:'s',v:'标题',style:{fill:'#ddeeff',bold:true,border:{top:{color:'#216622',style:'medium'}}}},
          B1:{t:'z',picture:{name:'红色方块',data:p.toDataURL(),width:12,height:12}},A2:{t:'s',v:'隐藏行',style:{fill:'#ff0000'}},A3:{t:'n',v:.5,z:'0.0%'}};
        s.columns=[{wpx:80},{wpx:100}];s.rows=[{hpx:36},{hidden:true},{hpx:32},{hpx:30}];
        s.merges=[{s:{r:2,c:0},e:{r:2,c:1}}];book.setContent(m);
        window.pixels=async blob=>{
          const image=await createImageBitmap(blob);
          const cv=document.createElement('canvas');cv.width=image.width;cv.height=image.height;
          const ctx=cv.getContext('2d');ctx.drawImage(image,0,0);image.close();
          const p=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data);
          // The two rows both contain text, whereas the empty area of the merged row stays white.
          let textInk=false;const data=ctx.getImageData(80,37,98,27).data;
          for(let i=0;i<data.length;i+=4)if(data[i]<90&&data[i+1]<90&&data[i+2]<90)textInk=true;
          return {size:[cv.width,cv.height],fill:p(50,20),border:p(39,0),picture:p(90,16),insideMerge:p(79,55),textInk};
        };
      },mode);
      const grid=page.getByRole('grid'),cell=k=>grid.locator('[data-address="'+k+'"]');
      await cell('A1').click();await grid.press('Shift+ArrowRight');await grid.press('Shift+ArrowDown');await grid.press('Shift+ArrowDown');
      const copy=async()=>{
        await page.getByRole('button',{name:'菜单',exact:true}).click();await page.getByRole('menuitem',{name:'编辑',exact:true}).click();
        await page.getByRole('menuitem',{name:'复制为图片',exact:true}).click();
      };
      await copy();
      const dialog=page.getByRole('dialog',{name:'选区图片'});
      let sample;
      if(mode==='secure'){
        await page.waitForFunction(()=>window.copied?.type==='image/png');sample=await page.evaluate(()=>pixels(copied));
        assert.equal(await dialog.count(),0);
      }else{
        await dialog.waitFor();
        sample=await dialog.getByRole('img').evaluate(async img=>pixels(await (await fetch(img.src)).blob()));
        const download=page.waitForEvent('download');await dialog.getByRole('button',{name:'下载 PNG'}).click();
        const file=await download;assert.match(file.suggestedFilename(),/Sheet1-A1-B3\.png$/);
        assert.equal((await fs.readFile(await file.path())).subarray(0,8).toString('hex'),'89504e470d0a1a0a');
        await dialog.getByRole('button',{name:'关闭'}).click();
      }
      assert.deepEqual(sample.size,[180,68]);assert.deepEqual(sample.fill,[221,238,255,255]);
      assert.deepEqual(sample.border,[33,102,34,255]);assert.deepEqual(sample.picture,[210,32,49,255]);
      assert.deepEqual(sample.insideMerge,[255,255,255,255]);assert.equal(sample.textInk,true);
      assert.equal(await page.evaluate(()=>changes),0);
      if(mode==='http'){
        await cell('A3').click();await copy();await dialog.waitFor();
        assert.deepEqual(await dialog.getByRole('img').evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight];}),[180,32]);
      }
      await page.close();
    }
    console.log('PASS selected cells as PNG, HTTP preview/download, native ClipboardItem and denied clipboard, physical sizes, hidden row, merge, text, formatting, image and read-only');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
