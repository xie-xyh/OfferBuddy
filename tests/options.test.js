const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'options.js'), 'utf8');
const fabSrc = fs.readFileSync(path.join(__dirname, '..', 'resume-fab.js'), 'utf8');

test('设置页监听 storage 变更并实时同步简历与补充资料', () => {
  assert.match(src, /chrome\.storage\.onChanged\.addListener/, '设置页没有监听外部保存');
  assert.match(src, /resumeMd/, '未同步简历');
  assert.match(src, /profileNotes/, '未同步补充资料');
  assert.match(src, /reconcileExternalTextUpdate/, '未保护本地未保存编辑');
});

test('多个网页上的悬浮助手同步简历且不覆盖未保存编辑', () => {
  assert.match(fabSrc, /chrome\.storage\.onChanged\.addListener/);
  assert.match(fabSrc, /reconcileExternalTextUpdate/);
  assert.match(fabSrc, /未保存内容未覆盖/);
});

test('设置页点击简历「完成」会立即保存，不依赖底部总保存', () => {
  assert.match(src, /async function saveResumeDocument/);
  assert.match(src, /chrome\.storage\.local\.set\(\{\s*resumeMd\s*[,}:]/);
  const toggle = src.slice(src.indexOf("$('resume-toggle').addEventListener"), src.indexOf('/* ---------- 简历字数'));
  assert.match(toggle, /saveResumeDocument/, '「完成」没有保存简历');
});

test('每次打开悬浮简历都从文档顶部展示', () => {
  assert.match(fabSrc, /function resetResumeViewport/);
  assert.match(fabSrc, /scrollTop\s*=\s*0/);
  assert.match(fabSrc, /setSelectionRange\(0,\s*0\)/);
  const open = fabSrc.slice(fabSrc.indexOf('async function togglePanel'), fabSrc.indexOf('/* ---------- 助手'));
  assert.match(open, /resetResumeViewport/, '打开面板时没有恢复到简历顶部');
});
