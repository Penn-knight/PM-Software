import test from 'node:test';
import assert from 'node:assert/strict';
import { caseLibrarySerials, moduleSerialPrefix } from '../case-library-serial.js';

test('module prefixes use the first two characters and real pinyin initials', () => {
  for (const [name, prefix] of Object.entries({ 季度:'JD', 绩效:'JX', 季度管理:'JD', 重庆:'CQ', 用户:'YH', 安全:'AQ', API:'AP', 季:'J', 未分类:'WF', ' api 测试 ':'AP' })) {
    assert.equal(moduleSerialPrefix(name), prefix, name);
  }
  assert.equal(moduleSerialPrefix(''), 'WF');
});

test('modules have independent padded ordinals, even when their prefixes collide', () => {
  const items=[{id:21,module:'季度',case_code:'OLD'}, {id:15,module:'绩效'}, {id:1,module:'季度'}, {id:9,module:'季度管理'}];
  const original=structuredClone(items);
  const serials=caseLibrarySerials(items, item=>item.module);
  assert.deepEqual(items,original);
  assert.equal(serials.get(1),'JD-0001');
  assert.equal(serials.get(21),'JD-0002');
  assert.equal(serials.get(15),'JX-0001');
  assert.equal(serials.get(9),'JD-0001');
  assert.deepEqual([...caseLibrarySerials([...items].reverse(), item=>item.module)], [...serials]);
  assert.equal(caseLibrarySerials([{id:500,module:'季度',source_case_id:21}], item=>item.module).get(500),'JD-0001');
});

test('large modules do not truncate or repeat sequence numbers', () => {
  const items=Array.from({length:10001},(_,index)=>({id:index+1}));
  assert.equal(caseLibrarySerials(items, ()=>'季度').get(10001),'JD-10001');
});

test('numbering one complete feature matches the category-wide serials for mixed AI and manual cases', () => {
  const items = [
    { id: 9, module: '季度', source: 'ai' },
    { id: 4, module: '季度管理', source: 'ai' },
    { id: 8, module: '季度' },
    { id: 3, module: '季度管理' },
    { id: 2, module: '季度', source: 'ai' },
  ];
  const group = item => item.module;
  const selected = items.filter(item => group(item) === '季度');
  const full = caseLibrarySerials(items, group, selected);
  const scoped = caseLibrarySerials(selected, group);
  assert.deepEqual(selected.map(item => scoped.get(item.id)), [1, 'JD-0002', 2]);
  assert.deepEqual([...scoped], [...full].filter(([id]) => selected.some(item => item.id === id)));
});
