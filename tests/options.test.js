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

test('悬浮组件按当前页面缓存并恢复滚动位置', () => {
  assert.match(fabSrc, /fabPageScrollCache/);
  assert.match(fabSrc, /location\.origin[\s\S]*location\.pathname[\s\S]*location\.search[\s\S]*location\.hash/);
  assert.match(fabSrc, /updatePageScrollCache/);
  assert.match(fabSrc, /restorePanelScroll/);
  const open = fabSrc.slice(fabSrc.indexOf('async function togglePanel'), fabSrc.indexOf('/* ---------- 助手'));
  assert.match(open, /restorePanelScroll/, '再次打开面板时没有恢复当前位置');
  assert.match(open, /savePanelScroll/, '关闭面板时没有保存当前位置');
});

test('悬浮简历支持 Markdown 安全预览和编辑模式', () => {
  assert.match(fabSrc, /marked\.parse/);
  assert.match(fabSrc, /DOMPurify\.sanitize/);
  assert.match(fabSrc, /resumePreviewEl/);
  assert.match(fabSrc, /applyTabEdit/);
});

test('悬浮组件固定宽度且内容不产生横向滚动', () => {
  assert.match(fabSrc, /resumePreviewEl\.style\.cssText[\s\S]*overflow-y:auto[\s\S]*overflow-x:hidden/);
  assert.match(fabSrc, /overflow-wrap:anywhere/);
  assert.match(fabSrc, /table-layout:fixed/);
  assert.match(fabSrc, /taEl\.wrap\s*=\s*['"]soft['"]/);
});

test('预览区拖选文字后自动复制', () => {
  assert.match(fabSrc, /resumePreviewEl\.addEventListener\(['"]mouseup/);
  assert.match(fabSrc, /getSelection\(\)/);
  assert.match(fabSrc, /已自动复制选中文字/);
});

test('Markdown 渲染依赖在常驻与动态注入路径中都先于悬浮组件', () => {
  const manifest = fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8');
  const background = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  const popup = fs.readFileSync(path.join(__dirname, '..', 'popup.js'), 'utf8');
  for (const code of [manifest, background, popup]) {
    const markedAt = code.indexOf('vendor/marked.umd.js');
    const purifyAt = code.indexOf('vendor/purify.min.js');
    const fabAt = code.lastIndexOf('resume-fab.js');
    assert.ok(markedAt >= 0 && purifyAt >= 0 && fabAt > markedAt && fabAt > purifyAt);
  }
});

test('设置页的简历编辑和 Markdown 预览具有同样的 Tab / 拖选复制行为', () => {
  const editor = src.slice(src.indexOf("$('resume-md').addEventListener('keydown'"), src.indexOf('/* ---------- 上传简历'));
  assert.match(editor, /applyTabEdit/);
  assert.match(src, /\$\('resume-view'\)\.addEventListener\(['"]mouseup/);
  assert.match(src, /已自动复制选中文字/);
});

test('操作页面表单控件时悬浮组件保持展开', () => {
  const globals = fabSrc.slice(fabSrc.indexOf('/* ---------- 全局事件'), fabSrc.indexOf('/* 设置页 / popup'));
  assert.doesNotMatch(globals, /mousedown[^\n]*onDocMouseDown|onDocMouseDown[\s\S]*togglePanel\(false\)/,
    '点击组件外的表单控件不应自动收起');
  assert.match(globals, /Escape[\s\S]*togglePanel\(false\)/, 'Esc 仍应可主动收起组件');
});
