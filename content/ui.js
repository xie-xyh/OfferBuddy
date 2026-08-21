/* OfferBuddy — content/ui.js：页面填写徽标与填写控制（挂 globalThis.OBC.ui）
   徽标展示进度，填写期间附带 暂停/继续/中断 控件；
   控制是协作式的：acquireFill 领取控制块，各循环在检查点 waitIfPaused 挂起/退出。 */

(function () {
  const OBC = (globalThis.OBC = globalThis.OBC || {});
  const U = OBC.utils;

  let badgeEl = null;
  let badgeCtlWrap = null;
  let pauseBtnEl = null;
  let detailsBtnEl = null;
  let traceEl = null;
  let traceListEl = null;

  let fillCtl = null;      // 当前填写的控制块 { paused, aborted }
  let fillRunning = false; // 同一页面同时只允许一个填写流程

  function ensureBadge() {
    if (badgeEl && badgeEl.isConnected) return badgeEl;
    if (!document.getElementById('ob-style')) {
      const style = document.createElement('style');
      style.id = 'ob-style';
      style.textContent = `
        @keyframes ob-pulse { 0%,100% { box-shadow: 0 0 0 0 rgba(46,75,216,.45); } 50% { box-shadow: 0 0 0 7px rgba(46,75,216,0); } }
        @keyframes ob-spin { to { transform: rotate(360deg); } }
        .ob-filling { outline: 2px solid #2E4BD8 !important; outline-offset: 1px; animation: ob-pulse 1s ease-in-out infinite; }
        .ob-filled { outline: 2px solid #0E8A66 !important; outline-offset: 1px; }
        .ob-warn { outline: 2px solid #D97706 !important; outline-offset: 1px; }
        .ob-agent-trace { position:fixed;top:62px;right:16px;z-index:2147483646;width:min(390px,calc(100vw - 32px));max-height:46vh;overflow:auto;background:#111827;color:#e5e7eb;border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:10px 12px;box-shadow:0 8px 28px rgba(0,0,0,.32);font:12px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif; }
        .ob-agent-trace-row { display:flex;gap:7px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.08); }
        @media (prefers-reduced-motion: reduce) { .ob-filling { animation: none; } }
      `;
      document.documentElement.appendChild(style);
    }
    badgeEl = document.createElement('div');
    badgeEl.style.cssText = [
      'position:fixed', 'top:16px', 'right:16px', 'z-index:2147483647',
      'background:#1C2536', 'color:#fff', 'padding:9px 13px', 'border-radius:10px',
      'font:13px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif',
      'box-shadow:0 6px 20px rgba(0,0,0,.28)', 'max-width:340px',
      'display:flex', 'align-items:center', 'gap:8px', 'transition:opacity .35s',
    ].join(';');
    badgeCtlWrap = buildBadgeControls();
    detailsBtnEl = buildDetailsButton();
    document.documentElement.appendChild(badgeEl);
    return badgeEl;
  }

  function buildDetailsButton() {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = '详情';
    b.style.cssText = 'border:0;background:transparent;color:#93c5fd;padding:1px 2px;font-size:11.5px;font-family:inherit;cursor:pointer';
    b.addEventListener('click', () => {
      ensureTrace();
      traceEl.style.display = traceEl.style.display === 'none' ? 'block' : 'none';
    });
    return b;
  }

  function ensureTrace() {
    if (traceEl && traceEl.isConnected) return traceEl;
    traceEl = document.createElement('div');
    traceEl.className = 'ob-agent-trace';
    traceEl.style.display = 'none';
    const title = document.createElement('div');
    title.textContent = 'OfferBuddy Agent 运行轨迹';
    title.style.cssText = 'font-weight:650;color:#fff;margin-bottom:5px';
    traceListEl = document.createElement('div');
    traceEl.append(title, traceListEl);
    document.documentElement.appendChild(traceEl);
    return traceEl;
  }

  function agentEvent({ phase = '', status = 'working', label = '', message = '' } = {}) {
    ensureTrace();
    const row = document.createElement('div');
    row.className = 'ob-agent-trace-row';
    const color = status === 'success' ? '#34d399' : status === 'error' ? '#f87171' : status === 'warn' ? '#fbbf24' : '#93c5fd';
    const mark = document.createElement('span');
    mark.textContent = status === 'success' ? '✓' : status === 'error' ? '×' : status === 'warn' ? '!' : '•';
    mark.style.cssText = `color:${color};font-weight:700;flex:none`;
    const text = document.createElement('span');
    /* 调用方只传阶段/字段名/状态，不传实际填写值，避免在页面轨迹泄露简历正文。 */
    text.textContent = [phase, label, message].filter(Boolean).join(' · ');
    row.append(mark, text);
    traceListEl.appendChild(row);
    while (traceListEl.children.length > 40) traceListEl.children[0].remove();
    traceEl.scrollTop = traceEl.scrollHeight;
  }

  function resetAgentTrace() {
    ensureTrace();
    traceListEl.replaceChildren();
  }

  function buildBadgeControls() {
    const wrap = document.createElement('span');
    wrap.style.cssText = 'display:none;align-items:center;gap:6px;margin-left:2px;flex:none';
    const mk = label => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = 'border:1px solid rgba(255,255,255,.4);background:transparent;color:#fff;border-radius:6px;padding:2px 8px;font-size:11.5px;line-height:1.5;font-family:inherit;cursor:pointer';
      return b;
    };
    pauseBtnEl = mk('暂停');
    pauseBtnEl.addEventListener('click', () => {
      if (!fillCtl) return;
      fillCtl.paused = !fillCtl.paused;
      pauseBtnEl.textContent = fillCtl.paused ? '继续' : '暂停';
      /* 暂停与恢复都立即刷新徽标：恢复时若循环正在等大模型响应，
         「继续填写…」能让用户明确知道已恢复，而不是停留在「已暂停」 */
      if (fillCtl.paused) setBadge('已暂停 · 点击「继续」恢复', 'paused');
      else setBadge('继续填写…', 'working');
    });
    const stopBtn = mk('中断');
    stopBtn.addEventListener('click', () => {
      if (!fillCtl) return;
      if (fillCtl.aborted) return;
      fillCtl.aborted = true;
      fillCtl.paused = false; // 解除暂停让等待中的循环尽快看到中断
      setBadge('正在中断…', 'paused');
      try {
        const pending = fillCtl.abortHandler?.();
        if (pending?.catch) pending.catch(() => {});
      } catch { /* 取消通知失败仍保留本地 aborted 状态 */ }
    });
    wrap.append(pauseBtnEl, stopBtn);
    return wrap;
  }

  function showBadgeControls(show) {
    ensureBadge();
    badgeCtlWrap.style.display = show ? 'inline-flex' : 'none';
    if (show && pauseBtnEl) pauseBtnEl.textContent = '暂停';
  }

  function setBadge(text, mode = 'working') {
    const badge = ensureBadge();
    badge.style.opacity = '1';
    const icon = document.createElement('span');
    if (mode === 'working') {
      icon.style.cssText = 'width:12px;height:12px;flex:none;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;animation:ob-spin .7s linear infinite';
    } else {
      const color = mode === 'error' ? '#f87171' : mode === 'paused' ? '#F2B53A' : '#34d399';
      icon.style.cssText = `width:8px;height:8px;flex:none;border-radius:50%;background:${color}`;
    }
    const label = document.createElement('span');
    label.textContent = text;
    badge.replaceChildren(icon, label, badgeCtlWrap, detailsBtnEl);
  }

  function hideBadge() {
    if (badgeEl) badgeEl.style.opacity = '0';
  }

  /* ---------- 填写控制：暂停 / 继续 / 中断 ---------- */

  /* 领取填写权；已有流程在跑返回 null（调用方回 BUSY） */
  function acquireFill() {
    if (fillRunning) return null;
    fillRunning = true;
    fillCtl = { paused: false, aborted: false, abortHandler: null };
    showBadgeControls(true);
    return fillCtl;
  }

  function releaseFill() {
    showBadgeControls(false);
    fillCtl = null;
    fillRunning = false;
  }

  /* 暂停时挂起等待；返回 true 表示已中断（循环应立刻收尾） */
  async function waitIfPaused() {
    while (fillCtl && fillCtl.paused && !fillCtl.aborted) await U.sleep(200);
    return !fillCtl || fillCtl.aborted;
  }

  function setAbortHandler(handler) {
    if (fillCtl) fillCtl.abortHandler = typeof handler === 'function' ? handler : null;
  }

  OBC.ui = {
    setBadge,
    hideBadge,
    showBadgeControls,
    acquireFill,
    releaseFill,
    waitIfPaused,
    setAbortHandler,
    agentEvent,
    resetAgentTrace,
  };
})();
