import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {createRequestCoordinator}=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync(new URL('../request-coordinator.js',import.meta.url))).toString('base64'));
test('concurrent reads share a request, completed reads remain fresh',async()=>{
 const c=createRequestCoordinator();let calls=0;const run=async()=>{calls++;return {value:calls}};
 const [a,b]=await Promise.all([c.read('user/project',run),c.read('user/project',run)]);
 assert.equal(calls,1);assert.equal(a,b);await c.read('user/project',run);assert.equal(calls,2);
});
test('writes isolate outstanding reads and cleanup cannot evict a newer read',async()=>{
 const c=createRequestCoordinator();let oldResolve,newResolve;
 const a=c.read('key',()=>new Promise(r=>oldResolve=r));await Promise.resolve();c.invalidate();
 const b=c.read('key',()=>new Promise(r=>newResolve=r));await Promise.resolve();oldResolve('old');await a;
 assert.equal(c.read('key',()=>{throw Error('duplicate')}),b);newResolve('new');assert.equal(await b,'new');
});
test('failed requests are retryable and user/project keys stay separate',async()=>{
 const c=createRequestCoordinator();await assert.rejects(c.read('a',()=>Promise.reject(Error('offline'))));
 assert.equal(await c.read('a',()=>1),1);assert.deepEqual(await Promise.all([c.read('a',()=>2),c.read('b',()=>3)]),[2,3]);
});
