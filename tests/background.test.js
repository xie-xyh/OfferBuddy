/* OfferBuddy — background.js 结构回归测试
   MV3 Service Worker 30s 无活动会被终止，长 LLM 请求期间必须保活。
   该 bug 曾导致「解析请求无响应」，此处锁定修复不再回退。
   运行：node --test */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');

test('长请求期间有 Service Worker 保活机制', () => {
  assert.match(src, /keepAlive/i, '缺少 keepAlive 定时器');
  assert.match(src, /getPlatformInfo/, '缺少 chrome.runtime.getPlatformInfo 保活调用');
  assert.match(src, /clearInterval\(keepAlive\)/, 'keepAlive 未被清理，可能泄漏');
});

test('请求超时足够覆盖长简历解析（>= 90s）', () => {
  const m = src.match(/REQUEST_TIMEOUT_MS\s*=\s*(\d+)/);
  assert.ok(m, '未找到 REQUEST_TIMEOUT_MS');
  assert.ok(Number(m[1]) >= 90000, `超时 ${m[1]}ms 太短`);
});

test('页面助手为流式通道（CHAT_STREAM Port + SSE）', () => {
  assert.match(src, /onConnect/, '缺少 Port 长连接监听');
  assert.match(src, /CHAT_STREAM/, '缺少 CHAT_STREAM 通道');
  assert.match(src, /stream:\s*true/, '未开启 stream 流式请求');
  assert.match(src, /parseSseDataLine/, '缺少 SSE 行解析');
  assert.match(src, /text\/event-stream/, '缺少非流式响应的降级处理');
  assert.match(src, /AGENT_PROMPT/, '缺少助手系统 prompt');
});

test('generateFill 经 buildFillUserMessage 拼装（含补充资料依据）', () => {
  assert.match(src, /buildFillUserMessage/, 'generateFill 未使用 buildFillUserMessage');
  assert.match(src, /profileNotes/, '未读取/传递 profileNotes 补充资料');
});

test('全链路日志：加载 logger 且各请求路径有埋点', () => {
  assert.match(src, /importScripts\('shared\/core\.js', 'shared\/agent\.js', 'shared\/logger\.js'\)/, '未加载 Agent/logger 共享模块');
  assert.match(src, /OBLog\.createLogger\('background'\)/, '缺少 background 日志器');
  assert.match(src, /生成填写值开始/, 'generateFill 缺少开始日志');
  assert.match(src, /生成填写值完成/, 'generateFill 缺少完成日志');
  assert.match(src, /条目规划完成/, 'planEntries 缺少完成日志');
  assert.match(src, /简历解析完成/, 'parseResume 缺少完成日志');
  assert.match(src, /页面助手对话开始/, 'streamChatAssist 缺少开始日志');
  assert.match(src, /重试第/, '重试缺少日志');
});

test('日志不记录敏感信息（Key / 简历正文）', () => {
  /* 日志调用中不得直接出现 apiKey / resumeMd 原文变量 */
  const logCalls = src.match(/log\.(debug|info|warn|error)\([\s\S]*?\);/g) || [];
  assert.ok(logCalls.length >= 8, '日志埋点数量异常');
  for (const call of logCalls) {
    assert.ok(!/apiKey/.test(call), `日志疑似包含 Key：${call.slice(0, 80)}`);
    assert.ok(!/resumeMd[^\w]|cfg\.resumeMd,/.test(call) || /resumeLen/.test(call), `日志疑似包含简历正文：${call.slice(0, 80)}`);
  }
});

test('Agent 本地缓存 Markdown 板块，不在准备阶段调用模型', () => {
  assert.match(src, /PREPARE_AGENT/, '缺少 Agent 准备消息');
  assert.match(src, /AGENT_PLAN/, '缺少 Agent 规划消息');
  assert.match(src, /resumeProfileHash/, '缺少结构化简历缓存指纹');
  assert.match(src, /buildLocalResumeProfile/, '准备阶段未使用本地 Markdown 解析');
  assert.match(src, /AGENT_PLAN_PROMPT/, '缺少逐轮动作规划提示词');
  assert.match(src, /隐私协议/, 'Agent 不应替用户勾选法律同意项');
  const ensureFn = src.slice(src.indexOf('async function ensureResumeProfile'), src.indexOf('async function prepareAgent'));
  assert.ok(!/callChat|fetch\(/.test(ensureFn), '准备简历不应发起模型或网络请求');
});

test('Agent 中断会按 runId abort 正在进行的模型请求且不会重试', () => {
  assert.match(src, /AGENT_CANCEL/, '缺少 Agent 取消消息');
  assert.match(src, /activeAgentControllers/, '缺少活动请求控制器注册表');
  assert.match(src, /controller\.abort\(/, '取消消息没有中止 fetch');
  assert.match(src, /error:\s*'CANCELLED'/, '中止请求没有返回 CANCELLED');
  assert.match(src, /requestId/, '模型请求没有关联 runId/requestId');
});
