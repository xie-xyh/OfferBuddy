/* OfferBuddy — 悬浮简历按钮（常驻 content script，manifest 声明注入；
   扩展重载 / popup 打开开关时也会由 background / popup 主动补注入已打开页面）
   页面右下角悬浮 logo 圆角按钮，面板双 tab：
   - 简历：查看 / 编辑 / 复制 chrome.storage.local 里的简历 Markdown，保存后即被下次填写直接使用；
   - 助手：基于简历 + 补充资料与模型对话，代写简历没有的内容（自我介绍/游戏经历等），
     成稿可插入聚焦字段、复制、或存入补充资料（自动填写时作为依据）。
   按钮可拖拽移动，位置存 storage 跨页面生效。可在扩展 popup 里关闭。
   开关与位置钳制（isResumeFabEnabled / clampFabPos）在 shared/core.js，本文件只做 DOM 与存储交互。
   样式说明：关键布局样式一律用 style.cssText 内联（CSSOM 不受页面 CSP 限制）。
   生命周期：扩展重载后旧实例的 chrome 通道会失效（Extension context invalidated），
   本脚本检测到失效即自毁（移除 UI 与全部监听），由重载后新注入的实例接管。 */

(() => {
  if (window.__offerBuddyFabLoaded) return;
  window.__offerBuddyFabLoaded = true;

  const OB = globalThis.OB;
  const BTN_ID = 'ob-resume-fab';
  const PANEL_ID = 'ob-resume-panel';
  const SCROLL_CACHE_KEY = 'fabPageScrollCache';
  const SCROLL_CACHE_LIMIT = 50;
  const BTN_SIZE = 40;
  const FONT = '-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';

  let btnEl = null;
  let panelEl = null;
  let taEl = null;
  let resumePreviewEl = null;
  let resumeEditBtn = null;
  let resumeSaveBtn = null;
  let resumeEditing = false;
  let statusEl = null;
  let loadedValue = '';   // 简历 tab 打开时从存储读到的原文，用于判断用户是否正在编辑
  let fabPos = null;      // {x, y} 用户拖到过的位置；null = 默认右下角
  let drag = null;        // 拖拽中的临时状态
  let suppressClick = false; // 拖拽结束的 mouseup 后会紧跟一次 click，需吞掉
  let pageScrollCache = {}; // 完整页面地址 → 简历预览/编辑/助手的滚动位置

  /* 助手 tab 状态（聊天历史只存内存，刷新清空） */
  let activeTab = 'resume';
  let chatListEl = null;
  let chatInputEl = null;
  let chatSendEl = null;
  let chatMessages = [];
  let chatSending = false;
  let lastFocusEl = null; // 页面上最后聚焦的可填控件（供「插入聚焦字段」）

  /* ---------- 上下文失效自毁 ---------- */

  let dead = false;
  const alive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const watchdog = setInterval(() => { if (!alive()) destroy(); }, 5000);

  function destroy() {
    if (dead) return;
    dead = true;
    clearInterval(watchdog);
    btnEl?.remove();
    panelEl?.remove();
    document.removeEventListener('mousemove', onDragMove);
    document.removeEventListener('mouseup', onDragEnd);
    document.removeEventListener('keydown', onDocKeyDown);
    document.removeEventListener('focusin', onFocusIn, true);
    window.removeEventListener('resize', applyFabPosition);
    window.__offerBuddyFabLoaded = false;
  }

  /* chrome 调用的统一兜底：上下文失效 → 自毁并吞掉错误（避免 Uncaught in promise） */
  function safeChrome(fn) {
    let p;
    try { p = fn(); } catch (e) {
      if (!alive()) { destroy(); return Promise.resolve(undefined); }
      throw e;
    }
    return Promise.resolve(p).catch(e => {
      if (!alive()) { destroy(); return undefined; }
      throw e;
    });
  }

  /* 事件入口的哨兵：已失效则自毁并直接返回 */
  function guardDead() {
    if (alive()) return false;
    destroy();
    return true;
  }

  function setStatus(text) {
    statusEl.textContent = text;
    if (text) setTimeout(() => { if (statusEl.textContent === text) statusEl.textContent = ''; }, 2500);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  async function copyResume(text) {
    if (await copyText(text)) return true;
    /* 页面无焦点 / 剪贴板权限被拒时降级 execCommand */
    try {
      taEl.focus();
      taEl.select();
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }

  /* ---------- 按钮位置与拖拽 ---------- */

  function applyFabPosition() {
    if (!btnEl) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const p = fabPos || { x: vw - BTN_SIZE - 16, y: vh - BTN_SIZE - 16 };
    const c = OB.clampFabPos(p.x, p.y, vw, vh, BTN_SIZE);
    btnEl.style.left = `${c.x}px`;
    btnEl.style.top = `${c.y}px`;
  }

  function onDragMove(e) {
    if (!drag) return;
    if (!drag.moved) {
      if (Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) < 4) return;
      drag.moved = true;
      btnEl.style.cursor = 'grabbing';
      if (panelEl.style.display !== 'none') togglePanel(false); // 拖动时收起面板，免得落在原地
    }
    fabPos = { x: e.clientX - drag.offX, y: e.clientY - drag.offY };
    applyFabPosition();
  }

  function onDragEnd() {
    if (!drag) return;
    if (drag.moved) {
      const c = OB.clampFabPos(fabPos.x, fabPos.y, window.innerWidth, window.innerHeight, BTN_SIZE);
      fabPos = c;
      applyFabPosition();
      safeChrome(() => chrome.storage.local.set({ fabPos: c }));
      suppressClick = true;
    }
    btnEl.style.cursor = 'grab';
    drag = null;
  }

  function bindDrag() {
    btnEl.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); // 避免拖出文本选区、触发图片原生拖拽
      const r = btnEl.getBoundingClientRect();
      drag = { startX: e.clientX, startY: e.clientY, offX: e.clientX - r.left, offY: e.clientY - r.top, moved: false };
    });
    document.addEventListener('mousemove', onDragMove);
    document.addEventListener('mouseup', onDragEnd);
  }

  /* ---------- 面板骨架与双 tab ---------- */

  /* 跟随按钮位置展开：下方空间够就向下，否则向上；横向与按钮右对齐并钳在视口内 */
  function placePanel() {
    const r = btnEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pw = Math.min(440, vw - 32);
    const ph = Math.min(560, vh * 0.72);
    const openDown = vh - r.bottom - 8 >= Math.min(ph, 320);
    const top = openDown ? r.bottom + 8 : Math.max(8, r.top - 8 - ph);
    const left = Math.min(Math.max(8, r.right - pw), vw - pw - 8);
    panelEl.style.top = `${Math.round(top)}px`;
    panelEl.style.left = `${Math.round(left)}px`;
    panelEl.style.width = `${Math.round(pw)}px`;
    panelEl.style.height = `${Math.round(ph)}px`;
  }

  let resumeViewEl = null;
  let chatViewEl = null;
  let tabBtns = {};

  function currentPageKey() {
    return `${location.origin}${location.pathname}${location.search}${location.hash}`;
  }

  function capturePanelScroll() {
    return {
      resumePreview: resumePreviewEl?.scrollTop || 0,
      resumeEditor: taEl?.scrollTop || 0,
      chat: chatListEl?.scrollTop || 0,
    };
  }

  function savePanelScroll() {
    const pageKey = currentPageKey();
    const state = capturePanelScroll();
    pageScrollCache = OB.updatePageScrollCache(
      pageScrollCache,
      pageKey,
      state,
      SCROLL_CACHE_LIMIT,
    );
    /* 写入前合并 storage 最新值，避免多个招聘页面同时打开时互相覆盖缓存。 */
    safeChrome(async () => {
      const cfg = await chrome.storage.local.get(SCROLL_CACHE_KEY);
      pageScrollCache = OB.updatePageScrollCache(
        cfg?.[SCROLL_CACHE_KEY] || pageScrollCache,
        pageKey,
        state,
        SCROLL_CACHE_LIMIT,
      );
      await chrome.storage.local.set({ [SCROLL_CACHE_KEY]: pageScrollCache });
    });
  }

  function restorePanelScroll() {
    const saved = pageScrollCache[currentPageKey()] || {};
    const apply = () => {
      if (resumePreviewEl) resumePreviewEl.scrollTop = saved.resumePreview || 0;
      if (taEl) taEl.scrollTop = saved.resumeEditor || 0;
      if (chatListEl) chatListEl.scrollTop = saved.chat || 0;
    };
    apply();
    requestAnimationFrame(apply); // Markdown 渲染和输入框 focus 完成后再恢复一次
  }

  /* textarea 在重新赋值后默认把光标放到文末，focus 会连带滚到底部。
     首次进入编辑时先固定顶部；打开面板后再恢复该页面的缓存位置。 */
  function resetResumeViewport() {
    if (!taEl) return;
    taEl.setSelectionRange(0, 0);
    taEl.scrollTop = 0;
    requestAnimationFrame(() => {
      if (!taEl) return;
      taEl.setSelectionRange(0, 0);
      taEl.scrollTop = 0;
    });
  }

  function styleMarkdownPreview() {
    if (!resumePreviewEl) return;
    resumePreviewEl.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((el, i) => {
      el.style.cssText = `margin:${i ? '16px' : '4px'} 0 8px;color:#172033;font-weight:700;line-height:1.35;font-size:${i ? 15 : 19}px`;
    });
    resumePreviewEl.querySelectorAll('p').forEach(el => { el.style.cssText = 'margin:6px 0;line-height:1.7'; });
    resumePreviewEl.querySelectorAll('ul,ol').forEach(el => { el.style.cssText = 'margin:7px 0;padding-left:22px'; });
    resumePreviewEl.querySelectorAll('li').forEach(el => { el.style.cssText = 'margin:3px 0;line-height:1.65'; });
    resumePreviewEl.querySelectorAll('blockquote').forEach(el => { el.style.cssText = 'margin:8px 0;padding:5px 10px;border-left:3px solid #AAB7D4;background:#F6F8FC;color:#536078'; });
    resumePreviewEl.querySelectorAll('pre').forEach(el => { el.style.cssText = 'max-width:100%;box-sizing:border-box;margin:8px 0;padding:9px 10px;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:7px;background:#F0F2F7;font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace'; });
    resumePreviewEl.querySelectorAll('code').forEach(el => { if (el.parentElement?.tagName !== 'PRE') el.style.cssText = 'padding:1px 4px;border-radius:4px;background:#F0F2F7;font-family:ui-monospace,SFMono-Regular,Menlo,monospace'; });
    resumePreviewEl.querySelectorAll('a').forEach(el => {
      el.style.cssText = 'color:#2E4BD8;text-decoration:underline';
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
    });
    resumePreviewEl.querySelectorAll('table').forEach(el => { el.style.cssText = 'width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;margin:8px 0;font-size:12px'; });
    resumePreviewEl.querySelectorAll('th,td').forEach(el => { el.style.cssText = 'padding:5px 7px;border:1px solid #DDE2EC;text-align:left;overflow-wrap:anywhere'; });
  }

  function renderResumeMarkdown() {
    if (!resumePreviewEl) return;
    const md = String(taEl?.value || '');
    if (!md.trim()) {
      resumePreviewEl.textContent = '还没有简历，点击「编辑」粘贴 Markdown。';
      resumePreviewEl.style.color = '#8590A6';
      return;
    }
    resumePreviewEl.style.color = '#1C2536';
    resumePreviewEl.innerHTML = DOMPurify.sanitize(marked.parse(md, { breaks: true }), {
      FORBID_TAGS: ['script', 'style', 'iframe', 'img', 'video', 'audio', 'source'],
      FORBID_ATTR: ['style', 'onerror', 'onload'],
    });
    styleMarkdownPreview();
    resumePreviewEl.scrollTop = 0;
  }

  function setResumeEditorMode(editing) {
    resumeEditing = !!editing;
    if (!taEl || !resumePreviewEl) return;
    taEl.style.display = resumeEditing ? 'block' : 'none';
    resumePreviewEl.style.display = resumeEditing ? 'none' : 'block';
    if (resumeEditBtn) resumeEditBtn.textContent = resumeEditing ? '预览' : '编辑';
    if (resumeSaveBtn) resumeSaveBtn.style.display = resumeEditing ? '' : 'none';
    if (resumeEditing) {
      taEl.focus({ preventScroll: true });
      resetResumeViewport();
    } else renderResumeMarkdown();
  }

  function switchTab(tab) {
    activeTab = tab;
    resumeViewEl.style.display = tab === 'resume' ? 'flex' : 'none';
    chatViewEl.style.display = tab === 'chat' ? 'flex' : 'none';
    for (const [name, btn] of Object.entries(tabBtns)) {
      const active = name === tab;
      btn.style.color = active ? '#fff' : 'rgba(255,255,255,.55)';
      btn.style.borderBottom = active ? '2px solid #fff' : '2px solid transparent';
    }
    if (tab === 'chat' && !chatMessages.length) showChatHint();
  }

  async function togglePanel(show) {
    if (guardDead()) return;
    const opening = show === undefined ? panelEl.style.display === 'none' : show;
    if (opening) {
      const cfg = await safeChrome(() => chrome.storage.local.get('resumeMd'));
      if (dead) return;
      loadedValue = cfg?.resumeMd || '';
      taEl.value = loadedValue;
      statusEl.textContent = '';
      placePanel();
      panelEl.style.display = 'flex';
      if (activeTab === 'chat') chatInputEl.focus();
      else setResumeEditorMode(!loadedValue.trim());
      restorePanelScroll();
    } else {
      savePanelScroll();
      panelEl.style.display = 'none';
    }
  }

  /* ---------- 助手：聚焦字段追踪与插入 ---------- */

  function isTextEditable(el) {
    if (!el || !el.matches) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') {
      const t = (el.type || 'text').toLowerCase();
      return ['text', 'email', 'tel', 'url', 'number', 'search'].includes(t);
    }
    return false;
  }

  function onFocusIn(e) {
    if (panelEl && panelEl.contains(e.target)) return;
    if (isTextEditable(e.target)) lastFocusEl = e.target;
  }

  /* 与 content.js 的 setNativeValue 同源（React/Vue 受控组件必须走原生 setter），改动需同步 */
  function insertIntoFocused(text) {
    const el = lastFocusEl;
    if (!el || !el.isConnected) return false;
    el.focus();
    if (el.isContentEditable) {
      const sel = window.getSelection();
      sel.selectAllChildren(el);
      if (!document.execCommand('insertText', false, text)) el.innerText = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return true;
  }

  /* ---------- 助手：消息渲染与发送 ---------- */

  function chatErrorText(resp) {
    if (!resp) return '请求无响应，请重试';
    switch (resp.error) {
      case 'NO_API_KEY': return '未配置 API Key，请先在设置页填写';
      case 'NO_RESUME': return '还没有简历，请先在「简历」tab 或设置页添加';
      case 'API_ERROR':
      case 'NETWORK':
      case 'TIMEOUT': return `请求失败：${resp.detail || resp.error}`;
      default: return resp.detail || resp.error || '请求失败，请重试';
    }
  }

  function scrollChatToEnd() {
    chatListEl.scrollTop = chatListEl.scrollHeight;
  }

  function addBubble(role, text) {
    const mine = role === 'user';
    const wrap = document.createElement('div');
    wrap.style.cssText = `display:flex;flex-direction:column;${mine ? 'align-items:flex-end' : 'align-items:flex-start'};max-width:100%`;
    const bubble = document.createElement('div');
    bubble.textContent = text;
    bubble.style.cssText = [
      'max-width:88%', 'padding:8px 11px', 'border-radius:10px',
      'white-space:pre-wrap', 'word-break:break-word', 'font-size:12.5px', 'line-height:1.6',
      mine ? 'background:#2E4BD8;color:#fff' : 'background:#F0F2F7;color:#1C2536',
    ].join(';');
    wrap.appendChild(bubble);
    chatListEl.appendChild(wrap);
    scrollChatToEnd();
    return wrap;
  }

  /* assistant 成稿下的操作条：插入聚焦字段 / 复制 / 存入补充资料 */
  function addAssistantBubble(text) {
    const wrap = addBubble('assistant', text);
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:10px;margin-top:4px';
    const mkAction = label => {
      const a = document.createElement('button');
      a.type = 'button';
      a.textContent = label;
      a.style.cssText = `border:none;background:transparent;padding:0;cursor:pointer;font:11.5px/1.4 ${FONT};color:#2E4BD8`;
      return a;
    };
    const feedback = document.createElement('span');
    feedback.style.cssText = `font:11.5px/1.4 ${FONT};color:#0E8A66`;

    const insert = mkAction('插入聚焦字段');
    insert.addEventListener('click', () => {
      const ok = insertIntoFocused(text);
      feedback.textContent = ok ? '已插入 ✓' : '请先在页面上点击要填入的字段';
      feedback.style.color = ok ? '#0E8A66' : '#D97706';
    });
    const copy = mkAction('复制');
    copy.addEventListener('click', async () => {
      feedback.textContent = (await copyText(text)) ? '已复制 ✓' : '复制失败';
    });
    const saveNote = mkAction('存入补充资料');
    saveNote.addEventListener('click', async () => {
      const cfg = await safeChrome(() => chrome.storage.local.get('profileNotes'));
      if (dead) return;
      const cur = (cfg?.profileNotes || '').trim();
      await safeChrome(() => chrome.storage.local.set({ profileNotes: cur ? `${cur}\n\n---\n\n${text}` : text }));
      if (!dead) feedback.textContent = '已存入 ✓';
    });
    bar.append(insert, copy, saveNote, feedback);
    wrap.appendChild(bar);
    scrollChatToEnd();
  }

  function showChatHint() {
    const hint = document.createElement('div');
    hint.dataset.hint = '1';
    hint.style.cssText = `margin:auto;padding:0 18px;text-align:center;color:#9AA1B0;font:12px/1.8 ${FONT}`;
    hint.textContent = '可以让我按你的简历写自我介绍、游戏经历等表单里没有现成答案的内容。写好后可一键插入聚焦的表单字段，或存入补充资料让自动填写使用。';
    chatListEl.appendChild(hint);
  }

  /* 流式发送：连 CHAT_STREAM Port，delta 增量直接渲染进气泡（SSE），
     done 后再补操作条；断连/出错回滚本条用户消息并可重试 */
  async function sendChat(text) {
    if (!text || chatSending || guardDead()) return;
    chatSending = true;
    chatInputEl.disabled = true;
    chatSendEl.disabled = true;
    if (chatListEl.querySelector('[data-hint]')) chatListEl.replaceChildren();
    chatMessages.push({ role: 'user', content: text });
    addBubble('user', text);
    const thinking = addBubble('assistant', '思考中…');

    let port;
    try {
      port = chrome.runtime.connect({ name: 'CHAT_STREAM' });
    } catch {
      destroy();
      return;
    }

    let acc = '';
    let streamBubble = null; // 首个 delta 到达时替换「思考中…」
    let finish;
    const finished = new Promise(resolve => { finish = resolve; });
    port.onMessage.addListener(pkt => {
      if (pkt?.type === 'delta' && pkt.text) {
        if (!streamBubble) {
          thinking.remove();
          streamBubble = addBubble('assistant', '');
        }
        acc += pkt.text;
        streamBubble.firstChild.textContent = acc;
        scrollChatToEnd();
      } else if (pkt?.type === 'done') {
        finish({ ok: true });
      } else if (pkt?.type === 'error') {
        finish({ ok: false, resp: pkt });
      }
    });
    port.onDisconnect.addListener(() => finish({ ok: false, resp: null }));
    try {
      port.postMessage({ messages: chatMessages.slice(-20), page: { url: location.href, title: document.title } });
    } catch {
      finish({ ok: false, resp: null });
    }

    const result = await finished;
    try { port.disconnect(); } catch { /* 已断开 */ }
    if (dead) return;

    if (thinking.isConnected) thinking.remove();
    if (result.ok && acc) {
      streamBubble?.remove(); // 换成带操作条的正式气泡
      chatMessages.push({ role: 'assistant', content: acc });
      addAssistantBubble(acc);
    } else if (result.ok) {
      chatMessages.pop();
      addChatError({ error: 'EMPTY_RESULT', detail: '大模型未返回内容' }, text);
    } else {
      streamBubble?.remove();
      chatMessages.pop();
      addChatError(result.resp, text);
    }

    chatSending = false;
    chatInputEl.disabled = false;
    chatSendEl.disabled = false;
    chatInputEl.focus();
  }

  function addChatError(resp, pendingText) {
    const wrap = addBubble('assistant', chatErrorText(resp));
    wrap.firstChild.style.background = '#FDECEC';
    wrap.firstChild.style.color = '#B42318';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '重试';
    retry.style.cssText = `align-self:flex-start;margin-top:4px;border:none;background:transparent;padding:0;cursor:pointer;font:11.5px/1.4 ${FONT};color:#2E4BD8`;
    retry.addEventListener('click', () => { wrap.remove(); sendChat(pendingText); });
    wrap.appendChild(retry);
    scrollChatToEnd();
  }

  /* ---------- UI 构建 ---------- */

  function buildUi() {
    /* 能走到这里说明本实例是当前唯一存活实例（同世界重复注入已被防重入拦截），
       DOM 里残留的同名元素必是重载前旧实例的遗物，先清掉避免双按钮并存 */
    document.getElementById(BTN_ID)?.remove();
    document.getElementById(PANEL_ID)?.remove();

    btnEl = document.createElement('button');
    btnEl.id = BTN_ID;
    btnEl.type = 'button';
    btnEl.title = '我的简历与填写助手（OfferBuddy），可拖动';
    btnEl.style.cssText = [
      'position:fixed', 'left:0', 'top:0', 'z-index:2147483646',
      `width:${BTN_SIZE}px`, `height:${BTN_SIZE}px`, 'padding:0', 'border:none',
      'border-radius:12px', 'overflow:hidden', 'background:#fff', 'cursor:grab',
      'box-shadow:0 4px 14px rgba(0,0,0,.22), 0 0 0 1px rgba(0,0,0,.06)',
    ].join(';');
    const img = document.createElement('img');
    img.src = chrome.runtime.getURL('assets/offerbuddy-logo-v3-128.png');
    img.alt = 'OfferBuddy';
    img.draggable = false;
    img.style.cssText = 'width:100%;height:100%;display:block;pointer-events:none';
    btnEl.appendChild(img);
    btnEl.addEventListener('click', () => {
      if (suppressClick) { suppressClick = false; return; } // 拖拽残留的 click
      togglePanel();
    });
    bindDrag();

    panelEl = document.createElement('div');
    panelEl.id = PANEL_ID;
    panelEl.style.cssText = [
      'display:none', // 初始收起；内联 display 会盖过 hidden 属性的 UA 样式，故显隐直接改 display
      'position:fixed', 'left:0', 'top:0', 'z-index:2147483646',
      'flex-direction:column', 'box-sizing:border-box',
      'background:#fff', 'border-radius:12px', 'overflow:hidden',
      'box-shadow:0 12px 40px rgba(0,0,0,.32)', `font:13px/1.5 ${FONT}`,
    ].join(';');

    /* 头部：tab 栏 + 关闭 */
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;gap:14px;padding:0 14px;background:#1C2536;color:#fff;flex:none;height:40px';
    const mkTab = (name, label) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = `border:none;background:transparent;padding:10px 2px 8px;cursor:pointer;font:13px/1.4 ${FONT};color:rgba(255,255,255,.55);border-bottom:2px solid transparent`;
      b.addEventListener('click', () => switchTab(name));
      tabBtns[name] = b;
      return b;
    };
    head.append(mkTab('resume', '简历'), mkTab('chat', '助手'));
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', '关闭');
    close.style.cssText = 'margin-left:auto;border:none;background:transparent;color:rgba(255,255,255,.75);font-size:18px;line-height:1;cursor:pointer;padding:0 2px';
    close.addEventListener('click', () => togglePanel(false));
    head.appendChild(close);

    /* 简历 tab：Markdown 预览 / 编辑 + 保存/复制 */
    resumeViewEl = document.createElement('div');
    resumeViewEl.style.cssText = 'display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;overflow:hidden';
    resumePreviewEl = document.createElement('div');
    resumePreviewEl.style.cssText = `display:block;flex:1;min-width:0;min-height:0;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;padding:12px 16px;color:#1C2536;background:#fff;font:13px/1.65 ${FONT};overflow-wrap:anywhere;user-select:text;cursor:text`;
    resumePreviewEl.addEventListener('mouseup', async () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return;
      if (!resumePreviewEl.contains(selection.anchorNode) || !resumePreviewEl.contains(selection.focusNode)) return;
      const text = selection.toString().trim();
      if (!text) return;
      let copied = await copyText(text);
      if (!copied) {
        try { copied = document.execCommand('copy'); } catch { copied = false; }
      }
      setStatus(copied ? '已自动复制选中文字 ✓' : '自动复制失败');
    });
    taEl = document.createElement('textarea');
    taEl.wrap = 'soft';
    taEl.spellcheck = false;
    taEl.placeholder = '还没有简历。粘贴 Markdown 后点「保存」，或在扩展设置页上传文件解析。';
    taEl.style.cssText = 'display:none;flex:1;min-width:0;box-sizing:border-box;overflow-x:hidden;border:none;outline:none;resize:none;padding:12px 14px;tab-size:4;font:12.5px/1.65 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#1C2536;background:#fff';
    taEl.addEventListener('keydown', e => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      const edited = OB.applyTabEdit(taEl.value, taEl.selectionStart, taEl.selectionEnd, e.shiftKey);
      taEl.value = edited.value;
      taEl.setSelectionRange(edited.selectionStart, edited.selectionEnd);
      taEl.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;align-items:center;gap:8px;flex:none;padding:8px 12px;border-top:1px solid #E7EAF0';
    const btnCss = `border:none;border-radius:8px;padding:6px 14px;cursor:pointer;font:12.5px/1.4 ${FONT}`;
    resumeEditBtn = document.createElement('button');
    resumeEditBtn.type = 'button';
    resumeEditBtn.textContent = '编辑';
    resumeEditBtn.style.cssText = `${btnCss};background:#F0F2F7;color:#1C2536`;
    resumeEditBtn.addEventListener('click', () => setResumeEditorMode(!resumeEditing));
    resumeSaveBtn = document.createElement('button');
    resumeSaveBtn.type = 'button';
    resumeSaveBtn.textContent = '保存';
    resumeSaveBtn.style.cssText = `${btnCss};background:#2E4BD8;color:#fff`;
    resumeSaveBtn.addEventListener('click', async () => {
      await safeChrome(() => chrome.storage.local.set({ resumeMd: taEl.value }));
      if (dead) return;
      loadedValue = taEl.value;
      setResumeEditorMode(false);
      setStatus('已保存并渲染 ✓');
    });
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = '复制';
    copy.style.cssText = `${btnCss};background:#F0F2F7;color:#1C2536`;
    copy.addEventListener('click', async () => {
      setStatus(await copyResume(taEl.value) ? '已复制 ✓' : '复制失败');
    });
    statusEl = document.createElement('span');
    statusEl.style.cssText = 'margin-left:auto;font-size:12px;color:#0E8A66';
    foot.append(resumeEditBtn, resumeSaveBtn, copy, statusEl);
    resumeViewEl.append(resumePreviewEl, taEl, foot);

    /* 助手 tab：消息列表 + 输入行 */
    chatViewEl = document.createElement('div');
    chatViewEl.style.cssText = 'display:none;flex-direction:column;flex:1;min-width:0;min-height:0;overflow:hidden';
    chatListEl = document.createElement('div');
    chatListEl.style.cssText = 'flex:1;min-width:0;min-height:0;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;display:flex;flex-direction:column;gap:10px;padding:12px 14px';
    chatViewEl.appendChild(chatListEl);
    const inputRow = document.createElement('div');
    inputRow.style.cssText = 'display:flex;align-items:flex-end;gap:8px;flex:none;padding:8px 12px;border-top:1px solid #E7EAF0';
    chatInputEl = document.createElement('textarea');
    chatInputEl.rows = 2;
    chatInputEl.spellcheck = false;
    chatInputEl.placeholder = '如：按我的简历写一段 100 字自我介绍';
    chatInputEl.style.cssText = 'flex:1;border:none;outline:none;resize:none;padding:4px 0;font:12.5px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1C2536;background:#fff';
    chatInputEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { // isComposing：中文输入法选词 Enter 不触发发送
        e.preventDefault();
        const text = chatInputEl.value.trim();
        chatInputEl.value = '';
        sendChat(text);
      }
    });
    chatSendEl = document.createElement('button');
    chatSendEl.type = 'button';
    chatSendEl.textContent = '发送';
    chatSendEl.style.cssText = `${btnCss};background:#2E4BD8;color:#fff;flex:none`;
    chatSendEl.addEventListener('click', () => {
      const text = chatInputEl.value.trim();
      chatInputEl.value = '';
      sendChat(text);
    });
    inputRow.append(chatInputEl, chatSendEl);
    chatViewEl.appendChild(inputRow);

    panelEl.append(head, resumeViewEl, chatViewEl);
    document.documentElement.append(btnEl, panelEl);
    applyFabPosition();
    switchTab(activeTab);
  }

  function applyEnabled(enabled) {
    if (enabled) {
      if (!btnEl || !btnEl.isConnected) buildUi();
    } else {
      btnEl?.remove();
      panelEl?.remove();
      btnEl = panelEl = taEl = resumePreviewEl = resumeEditBtn = resumeSaveBtn = statusEl = chatListEl = chatInputEl = chatSendEl = null;
      resumeViewEl = chatViewEl = null;
      tabBtns = {};
    }
  }

  /* ---------- 全局事件 ---------- */

  /* 填写页上经常需要边看简历边操作下拉、日期、单选和弹窗，
     因此不再用「点击面板外部」自动收起。只保留按钮、关闭键和 Esc 主动收起。 */
  function onDocKeyDown(e) {
    if (e.key === 'Escape' && panelEl && panelEl.style.display !== 'none') togglePanel(false);
  }
  document.addEventListener('keydown', onDocKeyDown);
  document.addEventListener('focusin', onFocusIn, true);
  window.addEventListener('resize', applyFabPosition);

  /* 设置页 / popup 改动实时生效；简历在别处被改且本地未编辑时同步刷新；位置跨页面同步 */
  chrome.storage.onChanged.addListener((changes, area) => {
    if (guardDead()) return;
    if (area !== 'local') return;
    if ('showResumeFab' in changes) applyEnabled(OB.isResumeFabEnabled(changes.showResumeFab.newValue));
    if ('fabPos' in changes && !drag) {
      fabPos = changes.fabPos.newValue || null;
      applyFabPosition();
    }
    if (SCROLL_CACHE_KEY in changes) pageScrollCache = changes[SCROLL_CACHE_KEY].newValue || {};
    if ('resumeMd' in changes && panelEl && taEl) {
      const merged = OB.reconcileExternalTextUpdate(taEl.value, loadedValue, changes.resumeMd.newValue);
      loadedValue = merged.baseline;
      taEl.value = merged.value;
      if (merged.conflict) setStatus('其他页面已更新，当前未保存内容未覆盖');
      else if (merged.applied) {
        if (!resumeEditing) renderResumeMarkdown();
        if (panelEl.style.display !== 'none') setStatus('已同步最新简历 ✓');
      }
    }
  });

  (async () => {
    const cfg = await safeChrome(() => chrome.storage.local.get(['showResumeFab', 'fabPos', SCROLL_CACHE_KEY]));
    if (dead) return;
    fabPos = cfg?.fabPos || null;
    pageScrollCache = cfg?.[SCROLL_CACHE_KEY] || {};
    applyEnabled(OB.isResumeFabEnabled(cfg?.showResumeFab));
  })();
})();
