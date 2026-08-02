/* OfferBuddy — shared/logger.js 单元测试
   覆盖：环形缓冲上限、级别方法、format 输出、clear、无 chrome 环境不报错。
   运行：node --test */

const test = require('node:test');
const assert = require('node:assert/strict');

const OBLog = require('../shared/logger.js');

/* 测试期间关闭 console 镜像，避免数百条日志刷屏 */
OBLog._setMirror(false);

test('createLogger：四个级别方法写入对应 level 的条目', async () => {
  await OBLog.clear();
  const log = OBLog.createLogger('unit');
  log.debug('d1');
  log.info('i1', { n: 1 });
  log.warn('w1');
  log.error('e1', 'plain-data');
  const entries = OBLog.entries();
  assert.equal(entries.length, 4);
  assert.deepEqual(entries.map(e => e.level), ['debug', 'info', 'warn', 'error']);
  assert.ok(entries.every(e => e.tag === 'unit'));
  assert.deepEqual(entries[1].data, { n: 1 });
  assert.equal(entries[3].data, 'plain-data');
  assert.ok(entries.every(e => typeof e.ts === 'number' && e.ts > 0));
});

test('环形缓冲：超过 300 条丢最旧', async () => {
  await OBLog.clear();
  const log = OBLog.createLogger('ring');
  for (let i = 0; i < 305; i++) log.info(`m${i}`);
  const entries = OBLog.entries();
  assert.equal(entries.length, OBLog.MAX_ENTRIES);
  assert.equal(entries[0].msg, 'm5', '最旧的 5 条应被丢弃');
  assert.equal(entries[entries.length - 1].msg, 'm304');
});

test('format：单行文本 [HH:MM:SS.mmm][LEVEL][tag] msg data', () => {
  const ts = new Date(2026, 0, 2, 3, 4, 5, 67).getTime();
  assert.match(
    OBLog.format({ ts, level: 'info', tag: 'content', msg: '字段识别', data: { count: 12 } }),
    /^\[\d{2}:\d{2}:\d{2}\.\d{3}\]\[INFO\]\[content\] 字段识别 \{"count":12\}$/,
  );
  /* 无 data 时无尾部空格 */
  assert.match(
    OBLog.format({ ts, level: 'warn', tag: 'filler', msg: '填充失败' }),
    /\[WARN\]\[filler\] 填充失败$/,
  );
  /* data 为字符串时原样拼接 */
  assert.match(
    OBLog.format({ ts, level: 'error', tag: 'background', msg: '生成失败', data: 'NO_API_KEY' }),
    /\[ERROR\]\[background\] 生成失败 NO_API_KEY$/,
  );
});

test('clear：清空内存缓冲；无 chrome 环境全程不报错', async () => {
  await OBLog.clear();
  const log = OBLog.createLogger('clr');
  log.info('x');
  assert.equal(OBLog.entries().length, 1);
  await OBLog.clear();
  assert.equal(OBLog.entries().length, 0);
  /* Node 环境无 chrome.storage：写入与强制落盘都应静默跳过 */
  log.info('y');
  await OBLog._flush();
  assert.equal(OBLog.entries().length, 1);
  await OBLog.clear();
});
