/* OfferBuddy — 内容脚本编排入口
   站点适配器负责把 Moka / 飞书 / 智业及通用 DOM 转成统一字段；
   content/agent.js 负责 observe → plan → act → verify 的动态闭环。 */
(() => {
  if (window.__offerBuddyLoaded) return;
  window.__offerBuddyLoaded = true;

  const OBC = globalThis.OBC;
  const ui = OBC.ui;
  const adapters = OBC.adapters;
  const agent = OBC.agent;
  const log = globalThis.OBLog
    ? globalThis.OBLog.createLogger('content')
    : { debug() {}, info() {}, warn() {}, error() {} };

  async function startFill(refill) {
    const ctl = ui.acquireFill();
    if (!ctl) return { ok: false, error: 'BUSY', detail: '填写正在进行中，可在页面右上角暂停或中断' };
    try {
      const adapter = adapters.detect({ doc: document, host: location.hostname });
      log.info('站点适配', { site: adapter ? adapter.site : '通用识别', host: location.hostname });
      return await agent.run({ adapter, refill });
    } finally {
      ui.releaseFill();
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type !== 'RESUME_FILL_START') return undefined;
    startFill(!!msg.refill)
      .then(sendResponse)
      .catch(err => {
        log.error('Agent 填写异常', { error: String(err?.message || err).slice(0, 200) });
        ui.setBadge('Agent 中断', 'error');
        setTimeout(ui.hideBadge, 5000);
        sendResponse({ ok: false, error: 'FILL_FAILED', detail: String(err?.message || err) });
      });
    return true;
  });
})();
