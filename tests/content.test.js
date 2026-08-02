/* OfferBuddy — content 脚本结构回归测试
   content.js 已拆分为 content/ 模块（utils/ui/extractor/filler/planner/adapters）+ 编排入口，
   模块间经 globalThis.OBC 命名空间协作（MV3 executeScript 不支持 ES module）。
   填写过程的 暂停/继续/中断 与并发防护是用户可见的关键行为，用源码断言锁定，防止回退。
   运行：node --test */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

const MODULE_FILES = [
  'content/utils.js',
  'content/ui.js',
  'content/extractor.js',
  'content/filler.js',
  'content/planner.js',
  'content/adapters.js',
];
const srcs = Object.fromEntries([...MODULE_FILES, 'content.js', 'popup.js'].map(f => [f, read(f)]));
const allContent = [...MODULE_FILES, 'content.js'].map(f => srcs[f]).join('\n');

test('content/ 模块齐全且都挂到 globalThis.OBC 命名空间', () => {
  for (const f of MODULE_FILES) {
    assert.match(srcs[f], /globalThis\.OBC/, `${f} 未使用 OBC 命名空间`);
  }
  assert.match(srcs['content/utils.js'], /OBC\.utils\s*=/);
  assert.match(srcs['content/ui.js'], /OBC\.ui\s*=/);
  assert.match(srcs['content/extractor.js'], /OBC\.extractor\s*=/);
  assert.match(srcs['content/filler.js'], /OBC\.filler\s*=/);
  assert.match(srcs['content/planner.js'], /OBC\.planner\s*=/);
  assert.match(srcs['content/adapters.js'], /OBC\.adapters\s*=/);
});

test('不使用 ES module（MV3 executeScript 注入不支持）', () => {
  for (const f of [...MODULE_FILES, 'content.js']) {
    assert.ok(!/^\s*(import|export)\s/m.test(srcs[f]), `${f} 不应出现 import/export`);
  }
});

test('填写可随时暂停/继续/中断（徽标控件 + 协作式检查点）', () => {
  assert.match(srcs['content/ui.js'], /暂停/, '缺少「暂停」控件');
  assert.match(srcs['content/ui.js'], /中断/, '缺少「中断」控件');
  assert.match(srcs['content/ui.js'], /paused/, '缺少暂停状态');
  assert.match(srcs['content/ui.js'], /aborted/, '缺少中断状态');
  assert.match(srcs['content/ui.js'], /waitIfPaused/, '缺少暂停等待检查点');
});

test('同一页面重复触发填写有 BUSY 防护', () => {
  assert.match(srcs['content/ui.js'], /fillRunning/, '缺少填写中标记');
  assert.match(srcs['content.js'], /BUSY/, '缺少 BUSY 返回');
});

test('伪下拉选项按模块懒读取（填写前不做全量预读）', () => {
  assert.match(allContent, /下拉选项/, '缺少懒读取分支');
  const ex = srcs['content/extractor.js'];
  const collect = ex.slice(ex.indexOf('async function collectFields'), ex.indexOf('async function collectFields') + 1500);
  assert.ok(!/snapshotOptions/.test(collect), 'collectFields 不应再预读全部下拉选项');
});

test('中断结果带有 aborted 标记供 popup 展示', () => {
  assert.match(srcs['content.js'], /aborted:\s*true/, '中断结果缺少 aborted 标记');
});

test('编排入口：选择适配器 → 采集 → 规划添加 → 分批生成 → 回填', () => {
  const s = srcs['content.js'];
  assert.match(s, /adapters\.detect\(/, '缺少适配器选择');
  assert.match(s, /extractor\.collectFields\(adapter\)/, '采集未传入适配器');
  assert.match(s, /planner\.planAndClick\(/, '缺少添加条目规划');
  assert.match(s, /chunkFieldsByGroup/, '缺少按模块分批');
  assert.match(s, /filler\.fillOne\(/, '缺少回填调用');
});

test('适配器按 DOM 特征打分选择，域名仅作 tie-breaker', () => {
  const s = srcs['content/adapters.js'];
  assert.match(s, /detectScore/, '缺少特征打分函数');
  assert.ok(!/host(?:name)?\s*===?\s*['"]/.test(s), '不应按域名硬编码路由');
  for (const id of ['feishu', 'moka', 'zhiye']) {
    assert.match(s, new RegExp(`id:\\s*'${id}'`), `缺少 ${id} 适配器`);
  }
});

test('适配器统一输出结构 { site, module, entry, field, part, type, options, el }', () => {
  const s = srcs['content/adapters.js'];
  for (const key of ['site', 'module', 'entry', 'field', 'part', 'type', 'options', 'el']) {
    /* 兼容对象简写（module,）与键值对（module: x）两种写法 */
    assert.match(s, new RegExp(`\\b${key}\\s*[:,}]`), `适配器输出缺少 ${key}`);
  }
  assert.match(srcs['content/extractor.js'], /descriptorFromItem/, 'extractor 缺少适配器输出转换');
});

test('智业自定义单选组（customradio）全链路支持', () => {
  assert.match(srcs['content/adapters.js'], /findRadioOptions/, '适配器缺少单选组识别');
  assert.match(srcs['content/adapters.js'], /__radioOptions/, '适配器未挂选项元素');
  assert.match(srcs['content/extractor.js'], /customradio/, 'descriptor 转换未支持 customradio');
  assert.match(srcs['content/filler.js'], /fillCustomRadio/, 'filler 缺少单选组点击回填');
  assert.match(srcs['content.js'], /customradio/, '必填兜底未处理 customradio');
});

test('「添加」按钮容忍图标字体私有区字符前缀', () => {
  const core = read('shared/core.js');
  assert.match(core, /cleanLeadingIcons/, 'core 缺少图标字符清理');
  assert.match(core, /\\p\{L\}\\p\{N\}/, '清理正则应剥离开头非文字字符');
  assert.match(srcs['content/planner.js'], /isAddButtonText/, 'planner 应复用 core 的按钮文本判断');
});

test('全链路日志：content 各模块埋点且 popup 注入 logger', () => {
  for (const f of ['content.js', 'content/planner.js', 'content/extractor.js', 'content/filler.js']) {
    assert.match(srcs[f], /OBLog/, `${f} 未使用 OBLog`);
  }
  assert.match(srcs['content.js'], /站点适配/, '缺少适配器命中日志');
  assert.match(srcs['content.js'], /填写汇总/, '缺少填写汇总日志');
  assert.match(srcs['content/planner.js'], /条目规划结果/, 'planner 缺少规划结果日志');
  assert.match(srcs['content/extractor.js'], /伪下拉选项快照/, 'extractor 缺少快照日志');
  assert.match(srcs['content/filler.js'], /填充失败/, 'filler 缺少失败 warn');
  const m = srcs['popup.js'].match(/CONTENT_FILES\s*=\s*\[([\s\S]*?)\]/);
  const files = [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  assert.ok(files.includes('shared/logger.js'), '注入列表缺少 shared/logger.js');
  assert.ok(files.indexOf('shared/logger.js') < files.indexOf('content/utils.js'), 'logger 应先于 content 模块注入');
});

test('popup 按依赖顺序注入全部内容脚本（core 最前、content.js 最后）', () => {
  const m = srcs['popup.js'].match(/CONTENT_FILES\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(m, 'popup.js 缺少 CONTENT_FILES 注入列表');
  const files = [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  assert.equal(files[0], 'shared/core.js');
  assert.equal(files[files.length - 1], 'content.js');
  for (const f of MODULE_FILES) {
    assert.ok(files.includes(f), `注入列表缺少 ${f}`);
  }
  /* 依赖顺序：utils < ui/extractor < filler/planner/adapters < content.js */
  const idx = f => files.indexOf(f);
  assert.ok(idx('content/utils.js') < idx('content/ui.js'));
  assert.ok(idx('content/extractor.js') < idx('content/filler.js'));
  assert.ok(idx('content/adapters.js') < idx('content.js'));
});

test('恢复填写时徽标立即反馈（不停留在「已暂停」）', () => {
  assert.match(srcs['content/ui.js'], /继续填写/, '恢复后徽标应立即更新为「继续填写…」');
});

test('sendMessage 带看门狗超时，消息通道死亡不会永久挂起', () => {
  assert.match(srcs['content/utils.js'], /function sendMessage\(/, 'utils 缺少 sendMessage 看门狗');
  assert.match(srcs['content/utils.js'], /Promise\.race/, 'sendMessage 应带超时竞速');
  assert.match(srcs['content.js'], /sendMessage\(/, 'GENERATE_FILL 应走看门狗 sendMessage');
  assert.match(srcs['content/planner.js'], /U\.sendMessage\(/, 'PLAN_ENTRIES 应走看门狗 sendMessage');
  assert.ok(!/await chrome\.runtime\.sendMessage/.test(srcs['content.js'] + srcs['content/planner.js']),
    '填写链路不应再直接使用无超时的 chrome.runtime.sendMessage');
});
