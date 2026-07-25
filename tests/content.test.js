/* OfferBuddy — content.js 结构回归测试
   填写过程的 暂停/继续/中断 与并发防护是用户可见的关键行为，
   用源码断言锁定，防止回退。
   运行：node --test */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');

test('填写可随时暂停/继续/中断（徽标控件 + 协作式检查点）', () => {
  assert.match(src, /暂停/, '缺少「暂停」控件');
  assert.match(src, /中断/, '缺少「中断」控件');
  assert.match(src, /paused/, '缺少暂停状态');
  assert.match(src, /aborted/, '缺少中断状态');
  assert.match(src, /waitIfPaused/, '缺少暂停等待检查点');
});

test('同一页面重复触发填写有 BUSY 防护', () => {
  assert.match(src, /fillRunning/, '缺少填写中标记');
  assert.match(src, /BUSY/, '缺少 BUSY 返回');
});

test('伪下拉选项按模块懒读取（填写前不做全量预读）', () => {
  assert.match(src, /下拉选项/, '缺少懒读取分支');
  const collect = src.slice(src.indexOf('async function collectFields'), src.indexOf('async function collectFields') + 1200);
  assert.ok(!/snapshotOptions/.test(collect), 'collectFields 不应再预读全部下拉选项');
});

test('中断结果带有 aborted 标记供 popup 展示', () => {
  assert.match(src, /aborted:\s*true/, '中断结果缺少 aborted 标记');
});
