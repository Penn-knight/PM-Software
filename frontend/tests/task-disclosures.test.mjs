import assert from 'node:assert/strict';
import test from 'node:test';
import {createTaskDisclosures} from '../task-disclosures.js';

const turn = () => new Promise(resolve => setImmediate(resolve));
const item = {kind:'parent', list_id:0, item_id:13};
function cache() {
  const saved = new Map();
  return () => ({getItem:key=>saved.get(key), setItem:(key,value)=>saved.set(key,value), removeItem:key=>saved.delete(key)});
}

test('a stale read and a pending save preserve the most recent click', async () => {
  let finishRead, finishWrite;
  const writes = [];
  const preferences = createTaskDisclosures({accountID:1, projectID:2, isCurrent:()=>true, storage:cache(),
    request:(_, options) => {
      if (!options.body) return new Promise(resolve => { finishRead = resolve; });
      writes.push(options.body);
      return new Promise(resolve => { finishWrite = resolve; });
    },
  });
  const loading = preferences.load();
  assert.equal(preferences.expanded('parent',0,13), false);
  preferences.set('parent',0,13,true);
  finishRead({expanded:[]});
  await loading;
  assert.equal(preferences.expanded('parent',0,13), true);
  preferences.set('parent',0,13,false);
  finishWrite(); await turn();
  assert.deepEqual(writes,[{...item,expanded:true},{...item,expanded:false}]);
  finishWrite(); await turn();
  assert.equal(preferences.expanded('parent',0,13), false);
});

test('an unsent click survives reload and is resubmitted only by the owning account', async () => {
  const storage = cache();
  let online = false, writes = [];
  function prefs(accountID) {
    return createTaskDisclosures({accountID, projectID:2, isCurrent:()=>true, storage, request:async (_, options) => {
      if (!online) throw Error('offline');
      if (!options.body) return {expanded:[]};
      writes.push(options.body);
    }});
  }
  const first = prefs(1);
  first.set('parent',0,13,true); await turn();
  assert.equal(prefs(2).expanded('parent',0,13),false);
  const restored = prefs(1);
  assert.equal(restored.expanded('parent',0,13),true);
  online = true;
  await restored.load(); await turn();
  assert.deepEqual(writes,[{...item,expanded:true}]);
  const fresh = prefs(1);
  await fresh.load();
  assert.equal(fresh.expanded('parent',0,13),false);
});
