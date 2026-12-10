import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {readDashboardSnapshot:read,saveDashboardSnapshot:save,clearDashboardSnapshots:clear}=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync(new URL('../dashboard-snapshot.js',import.meta.url))).toString('base64'));
function storage(){const map=new Map();return {get length(){return map.size;},key:i=>[...map.keys()][i],getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};}
test('recent snapshots are scoped to both account and project and exclude credentials',()=>{
 const s=storage();save(s,1,2,{tasks:[{id:9}],token:'secret',user:{id:1}},1000);
 assert.equal(read(s,1,2,1001).tasks[0].id,9);
 assert.equal(read(s,2,2,1001),null);assert.equal(read(s,1,3,1001),null);
 assert.equal(s.getItem(s.key(0)).includes('secret'),false);
 assert.equal(read(s,1,2,301001),null);assert.equal(read(s,1,2,999),null);
});
test('invalid and unavailable storage fall back to fresh API data',()=>{
 const s=storage();save(s,1,2,{tasks:[]},1000);s.setItem(s.key(0),'broken');assert.equal(read(s,1,2,1001),null);
 const unavailable={getItem(){throw Error('disabled')},setItem(){throw Error('quota')}};
 assert.equal(read(unavailable,1,2),null);assert.doesNotThrow(()=>save(unavailable,1,2,{}));
});
test('logout and mutations can clear snapshots without removing preferences',()=>{
 const s=storage();s.setItem('preferences','keep');save(s,1,1,{});save(s,1,2,{});clear(s);
 assert.equal(s.length,1);assert.equal(s.getItem('preferences'),'keep');
});
