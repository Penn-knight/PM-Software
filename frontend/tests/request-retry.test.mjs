import test from 'node:test';
import assert from 'node:assert/strict';
import { retryRead } from '../request-retry.js';
test('transient reads recover with a bounded delay',async()=>{
 let calls=0;const delays=[];
 const result=await retryRead(async()=>{calls++;if(calls<3)throw Object.assign(new Error('unavailable'),{status:503});return 'ok';},{sleep:async ms=>delays.push(ms)});
 assert.equal(result,'ok');assert.equal(calls,3);assert.deepEqual(delays,[400,1000]);
});
test('persistent failures stop, writes and real authorization failures never retry',async()=>{
 for(const [method,status,count] of [['GET',503,3],['GET',401,1],['GET',403,1],['GET',404,1],['POST',503,1],['PATCH',503,1],['DELETE',503,1]]){
  let calls=0;await assert.rejects(retryRead(async()=>{calls++;throw Object.assign(Error('failure'),{status});},{method,sleep:async()=>{}}));assert.equal(calls,count,`${method} ${status}`);
 }
});
test('network recovery cannot retry after account change or cancellation',async()=>{
 let current=true,calls=0;await assert.rejects(retryRead(async()=>{calls++;throw new TypeError('Failed to fetch');},{isCurrent:()=>current,sleep:async()=>{current=false;}}),{name:'AbortError'});assert.equal(calls,1);
 const controller=new AbortController();calls=0;await assert.rejects(retryRead(async()=>{calls++;throw new TypeError('Failed to fetch');},{signal:controller.signal,sleep:async()=>controller.abort()}),{name:'AbortError'});assert.equal(calls,1);
 calls=0;assert.equal(await retryRead(async()=>{if(++calls===1)throw new TypeError('Failed to fetch');return 7;},{sleep:async()=>{}}),7);
});
