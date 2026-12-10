import test from "node:test";
import assert from "node:assert/strict";
import { mountTaskDesktopReminders, reminderHeading, reminderMessage } from "../task-desktop-reminders.js";

function setup(claim) {
  const events = new Map(), jobs = new Map();
  const ack = [], opened = [];
  let next = 0, now = 0;
  const host = {
    setTimeout(fn, delay) { jobs.set(++next, { fn, at: now + delay }); return next; },
    clearTimeout(id) { jobs.delete(id); },
    focus() {},
  };
  const bind = key => ({ addEventListener(type, fn) { events.set(key, fn); } });
  const element = { hidden: true, querySelector: bind };
  const page = { hidden: false, ...bind("visibility") };
  const reminders = mountTaskDesktopReminders({ element, host, page, claim, excludedProjects: () => [],
    acknowledge: async card => ack.push(card.id), navigate: async card => opened.push(card.entity_id), onError: assert.fail });
  async function advance(ms) {
    const until = now + ms;
    while (true) {
      const pending = [...jobs].sort((a, b) => a[1].at - b[1].at)[0];
      if (!pending || pending[1].at > until) break;
      now = pending[1].at;
      jobs.delete(pending[0]);
      pending[1].fn();
      await Promise.resolve();
      await Promise.resolve();
    }
    now = until;
  }
  return { element, page, host, reminders, advance, events, ack, opened };
}
const card = id => ({ id, entity_id: id + 100, project_id: 1, title: "数据同步", kind: "assigned" });

test("five seconds per task, immediate navigation or dismissal, one acknowledgment each", async () => {
  const cards = [card(1), card(2), card(3)];
  const f = setup(async () => ({ reminder: cards.shift() }));
  f.reminders.start();
  await f.advance(4999);
  assert.equal(f.element.hidden, false);
  assert.deepEqual(f.ack, []);
  await f.advance(1);
  assert.deepEqual(f.ack, [1]);
  f.events.get("[data-task-reminder-open]")();
  assert.equal(f.element.hidden, true);
  assert.deepEqual(f.opened, [102]);
  await Promise.resolve();
  await f.advance(0);
  f.events.get("[data-task-reminder-close]")();
  assert.deepEqual(f.ack, [1, 2, 3]);
  assert.deepEqual(f.opened, [102]);
});

test("logout discards in-flight claim; hidden page without native permission leaves the queue pending", async () => {
  let resolve, claims = 0;
  const f = setup(() => { claims++; return new Promise(done => { resolve = done; }); });
  f.page.hidden = true;
  f.reminders.start();
  await f.advance(10000);
  assert.equal(claims, 0);
  f.page.hidden = false;
  f.events.get("visibility")();
  await f.advance(0);
  assert.equal(claims, 1);
  f.reminders.stop();
  resolve({ reminder: card(1) });
  await Promise.resolve();
  await f.advance(10000);
  assert.equal(f.element.hidden, true);
  assert.deepEqual(f.ack, []);
  f.reminders.start();
  await f.advance(0);
  resolve({ reminder: card(1) });
  await Promise.resolve();
  assert.equal(f.element.hidden, false);
  f.reminders.stop();
  await f.advance(10000);
  assert.deepEqual(f.ack, []);
});

test("switching to native presentation preserves the original five-second deadline", async () => {
  const cards = [card(1), card(2)];
  const f = setup(async () => ({ reminder: cards.shift() }));
  let systemCard;
  f.host.Notification = class {
    static permission = "granted";
    constructor() { systemCard = this; }
    close() { this.closed = true; }
  };
  f.reminders.start();
  await f.advance(3000);
  f.page.hidden = true;
  f.events.get("visibility")();
  assert.equal(f.element.hidden, true);
  assert.ok(systemCard);
  await f.advance(1999);
  assert.deepEqual(f.ack, []);
  await f.advance(1);
  assert.deepEqual(f.ack, [1]);
  systemCard.onclick();
  assert.equal(systemCard.closed, true);
  assert.deepEqual(f.opened, [102]);
  assert.deepEqual(f.ack, [1, 2]);
});


test("document and folder collaborator invites format heading and message cleanly", () => {
  assert.equal(reminderHeading({ kind: "assigned" }), "任务助手");
  assert.equal(reminderHeading({ kind: "doc_invite" }), "文档协作通知");
  assert.equal(reminderHeading({ kind: "folder_invite" }), "文档协作通知");
  assert.equal(
    reminderMessage({ kind: "doc_invite", actor_name: "惠光奇", title: "你好呀", message: "惠光奇将你添加为文档「你好呀」的协作者（可编辑）：请查收" }),
    "惠光奇将你添加为文档「你好呀」的协作者（可编辑）：请查收",
  );
  assert.equal(
    reminderMessage({ kind: "doc_invite", actor_name: "惠光奇", title: "你好呀" }),
    "惠光奇将你添加为文档「你好呀」的协作者",
  );
  assert.equal(
    reminderMessage({ kind: "folder_invite", actor_name: "惠光奇", title: "设计资料" }),
    "惠光奇将你添加为文件夹「设计资料」的协作者",
  );
});

test("bug assignment, test case assignment, and @mention cards format heading and message cleanly", () => {
  assert.equal(reminderHeading({ kind: "bug_assigned" }), "缺陷助手");
  assert.equal(reminderHeading({ kind: "case_assigned" }), "用例助手");
  assert.equal(reminderHeading({ kind: "task_mention" }), "提及提醒");
  assert.equal(reminderHeading({ kind: "bug_mention" }), "提及提醒");
  assert.equal(reminderHeading({ kind: "doc_mention" }), "提及提醒");

  assert.equal(
    reminderMessage({ kind: "bug_assigned", actor_name: "惠光奇", title: "登录闪退" }),
    "惠光奇给你分配了缺陷 · 登录闪退",
  );
  assert.equal(
    reminderMessage({ kind: "case_assigned", actor_name: "惠光奇", title: "魔印解锁入口" }),
    "惠光奇给你分配了测试用例 · 魔印解锁入口",
  );
  assert.equal(
    reminderMessage({ kind: "bug_mention", actor_name: "唐硕林", title: "装备置灰", message: "@huiguangqi 请复测" }),
    "唐硕林在缺陷「装备置灰」中 @ 了你：@huiguangqi 请复测",
  );
  assert.equal(
    reminderMessage({ kind: "task_mention", actor_name: "唐硕林", title: "新手引导", message: "@huiguangqi 辛苦确认" }),
    "唐硕林在任务「新手引导」中 @ 了你：@huiguangqi 辛苦确认",
  );
  assert.equal(
    reminderMessage({ kind: "doc_mention", actor_name: "唐硕林", title: "发版文档" }),
    "唐硕林在文档「发版文档」中 @ 了你",
  );
});
