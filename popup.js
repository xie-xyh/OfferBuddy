/* AI 简历自动填写 — Popup：触发填写流程并展示结果 */

const fillBtn = document.getElementById('fill');
const statusEl = document.getElementById('status');
const $ = id => document.getElementById(id);

/* 内容脚本注入列表：按依赖顺序，shared/core.js 最前、编排入口 content.js 最后。
   各模块统一挂在 globalThis.OBC（utils → ui → extractor → filler → planner → adapters）。 */
const CONTENT_FILES = [
  'shared/core.js',
  'shared/agent.js',
  'shared/logger.js',
  'content/utils.js',
  'content/ui.js',
  'content/extractor.js',
  'content/filler.js',
  'content/planner.js',
  'content/adapters.js',
  'content/agent.js',
  'content.js',
];

document.getElementById('open-options').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

function setStatus(kind, text) {
  statusEl.className = `status ${kind || ''}`.trim();
  statusEl.textContent = text;
}

fillBtn.addEventListener('click', async () => {
  fillBtn.disabled = true;
  setStatus('working', '填写中，页面右上角有进度');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:/.test(tab.url || '')) {
      setStatus('error', '当前页面不支持注入（仅支持 http/https 页面）');
      return;
    }
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES });
    const refill = document.getElementById('refill').checked;
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'RESUME_FILL_START', refill });
    handleResult(resp);
  } catch (e) {
    setStatus('error', `失败：${e?.message || e}`);
  } finally {
    fillBtn.disabled = false;
  }
});

function handleResult(resp) {
  if (!resp) {
    setStatus('error', '内容脚本无响应，请刷新页面后重试');
    return;
  }
  if (resp.ok) {
    const parts = resp.aborted
      ? [`已中断：已填 ${resp.filled} / ${resp.total} 个字段`]
      : [`已填写 ${resp.filled} / ${resp.total} 个字段`];
    if (resp.existing) parts.push(`${resp.existing} 个已有内容未动`);
    if (resp.requiredEmpty) parts.push(`${resp.requiredEmpty} 个必填待补（页面已标黄）`);
    if (resp.skipped && resp.skipped.length) parts.push(`跳过：${resp.skipped.join('、')}`);
    if (resp.failedModules && resp.failedModules.length) parts.push(`生成失败：${resp.failedModules.join('、')}（可重试）`);
    setStatus('success', parts.join('；'));
    return;
  }
  switch (resp.error) {
    case 'NO_API_KEY':
      setStatus('error', '未配置 API Key，请点击下方「打开设置」填写');
      break;
    case 'NO_RESUME':
      setStatus('error', '未填写简历内容，请点击下方「打开设置」粘贴简历');
      break;
    case 'NO_FIELDS':
      setStatus('error', '本页未识别到可填写的表单字段');
      break;
    case 'API_ERROR':
    case 'NETWORK':
    case 'TIMEOUT':
      setStatus('error', `调用大模型失败：${resp.detail || resp.error}`);
      break;
    case 'BAD_JSON':
      setStatus('error', '大模型返回格式异常，请重试');
      break;
    case 'BUSY':
      setStatus('error', resp.detail || '填写正在进行中');
      break;
    default:
      setStatus('error', resp.detail || resp.error || '未知错误');
  }
}

/* 打开 popup 时先检查配置，缺什么提示什么（与 background.js 的读取逻辑一致：按厂商取 Key） */
(async () => {
  const cfg = await chrome.storage.local.get(['provider', 'apiKeys', 'apiKey', 'resumeMd', 'showResumeFab']);
  const provider = cfg.provider || 'deepseek';
  const apiKey = (cfg.apiKeys && cfg.apiKeys[provider]) || cfg.apiKey || '';
  if (!apiKey) setStatus('error', '尚未配置 API Key，请先打开设置');
  else if (!cfg.resumeMd || !cfg.resumeMd.trim()) setStatus('error', '尚未填写简历，请先打开设置');
  $('show-fab').checked = globalThis.OB.isResumeFabEnabled(cfg.showResumeFab);
})();

/* 悬浮简历按钮开关：即改即存（popup 无保存按钮），页面端靠 storage.onChanged 实时显隐。
   打开时额外向当前页补注入一次脚本——已注入过的页面靠防重入跳过，
   未注入的页面（如扩展重载前打开的）可立即出现按钮，无需刷新。 */
$('show-fab').addEventListener('change', async e => {
  await chrome.storage.local.set({ showResumeFab: e.target.checked });
  if (!e.target.checked) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id && /^https?:/.test(tab.url || '')) {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['shared/core.js', 'vendor/marked.umd.js', 'vendor/purify.min.js', 'resume-fab.js'],
      });
    }
  } catch { /* 当前页不可注入则等下次加载 */ }
});
