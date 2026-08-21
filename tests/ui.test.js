/* OfferBuddy — content/ui.js 行为级测试（暂停/继续/中断）
   用轻量假 DOM 驱动真实的徽标按钮，验证：
   1) 暂停后 waitIfPaused 挂起，点击「继续」能恢复；
   2) 恢复时徽标立即更新为「继续填写…」，不停留在「已暂停」；
   3) 暂停状态下点击「中断」能让等待中的循环以 aborted 退出。
   运行：node --test */

const test = require('node:test');
const assert = require('node:assert/strict');

/* ---------- 轻量假 DOM ---------- */

function makeEl(tag) {
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    style: {},
    textContent: '',
    _listeners: {},
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    click() { (this._listeners.click || []).forEach(fn => fn.call(this, { type: 'click' })); },
    append(...cs) { this.children.push(...cs); },
    appendChild(c) { this.children.push(c); return c; },
    replaceChildren(...cs) { this.children = cs; },
    setAttribute() {},
    getBoundingClientRect() { return { width: 100, height: 20 }; },
  };
  Object.defineProperty(el, 'isConnected', { get: () => true });
  return el;
}

globalThis.OB = require('../shared/core.js');
globalThis.getComputedStyle = () => ({ display: '', visibility: '' });
globalThis.document = {
  createElement: t => makeEl(t),
  getElementById: () => null,
  documentElement: makeEl('html'),
  body: makeEl('body'),
};

require('../content/utils.js');
require('../content/ui.js');
const ui = globalThis.OBC.ui;

const tick = ms => new Promise(r => setTimeout(r, ms));

/* 徽标节点查询：setBadge 每次 replaceChildren 重建文案节点，必须实时读取 */
function currentBadge() {
  const badge = document.documentElement.children.find(c => c.tagName === 'DIV');
  const [pauseBtn, stopBtn] = badge.children[2].children;
  return { badge, pauseBtn, stopBtn, labelText: () => badge.children[1].textContent };
}

test('暂停后点击继续能恢复 waitIfPaused，且徽标立即反馈', async () => {
  const ctl = ui.acquireFill();
  assert.ok(ctl, '首次领取填写权应成功');
  ui.setBadge('识别 3 个字段');
  const { pauseBtn, labelText } = currentBadge();

  /* 与真实流程一致：先暂停，循环走到检查点 waitIfPaused 时才挂起 */
  pauseBtn.click(); // 暂停
  assert.equal(pauseBtn.textContent, '继续');
  assert.match(labelText(), /已暂停/);

  let outcome = null;
  ui.waitIfPaused().then(aborted => { outcome = aborted ? 'aborted' : 'resumed'; });
  await tick(450);
  assert.equal(outcome, null, '暂停期间循环应挂起');

  pauseBtn.click(); // 继续
  assert.equal(pauseBtn.textContent, '暂停');
  await tick(450);
  assert.equal(outcome, 'resumed', '点击继续后循环应恢复');
  assert.match(labelText(), /继续填写/, '恢复后徽标应立即更新，不停留在已暂停');
  ui.releaseFill();
});

test('暂停状态下点击中断，等待中的循环以 aborted 退出', async () => {
  ui.acquireFill();
  ui.setBadge('填写中');
  const { pauseBtn, stopBtn } = currentBadge();

  pauseBtn.click(); // 先暂停
  let outcome = null;
  ui.waitIfPaused().then(aborted => { outcome = aborted ? 'aborted' : 'resumed'; });
  await tick(300);
  assert.equal(outcome, null);
  stopBtn.click(); // 中断
  await tick(300);
  assert.equal(outcome, 'aborted');
  ui.releaseFill();
});

test('填写中再次领取返回 null（BUSY 防护）', () => {
  assert.ok(ui.acquireFill());
  assert.equal(ui.acquireFill(), null);
  ui.releaseFill();
});

test('点击中断会立即执行当前流程注册的取消处理器', () => {
  ui.acquireFill();
  ui.setBadge('模型规划中');
  let canceled = 0;
  ui.setAbortHandler(() => { canceled++; });
  const { stopBtn, labelText } = currentBadge();
  stopBtn.click();
  assert.equal(canceled, 1);
  assert.match(labelText(), /正在中断/);
  ui.releaseFill();
});
