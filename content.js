/* OfferBuddy — 内容脚本
   由 popup 通过 chrome.scripting.executeScript 按需注入（先于它注入 shared/core.js）：
   识别字段（原生控件 + contenteditable 富文本 + 伪下拉，含分组与第几段经历）
   → 规划并点击「添加」→ 按模块分批调大模型（一批生成完立即回填，再处理下一批）
   → 本地校验 → 逐个可见地回填 → 必填缺漏标黄。
   纯逻辑（校验/匹配/分组编号/切批等）在 shared/core.js，本文件只做 DOM 交互。 */

(() => {
  if (window.__offerBuddyLoaded) return;
  window.__offerBuddyLoaded = true;

  const OB = globalThis.OB;
  const { norm, digitsOf, matchOption, normalizeDateValue, validateValue, assignEntryNumbers, isAddButtonText } = OB;
  const ADD_TEXT_RE = OB.ADD_TEXT_RE;

  const MAX_FIELDS = 120;
  const MAX_FAKE_SELECTS = 10;
  const MAX_SECTIONS = 6;
  const MAX_CLICKS_PER_SECTION = 4;
  const FILL_DELAY_MS = 160;
  const CLICK_WAIT_MS = 600;
  const PANEL_WAIT_MS = 350;
  const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'file', 'password']);
  const HEADING_SEL = 'h1,h2,h3,h4,h5,h6,legend,strong,b,[class*="title"],[class*="header"],[class*="Title"],[class*="Header"],[class*="section"],[class*="Section"],[class*="group"],[class*="Group"]';
  /* 类名 token 形如 el-select / ant-select-selector / select__trigger，排除 selected 之类 */
  const SELECT_TOKEN_RE = /(^|[-_])select([-_]|$)|combobox|cascader/i;
  const PANEL_TOKEN_RE = /dropdown|popover|popper|menu|cascader|(^|[-_])select([-_]|$)/i;

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- 基础工具 ---------- */

  function isVisible(el) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function textOf(node) {
    return (node?.innerText || '').replace(/\s+/g, ' ').trim();
  }

  function shortText(node) {
    const t = textOf(node);
    return (t && t.length <= 20) ? t : '';
  }

  function getLabel(el) {
    if (el.labels && el.labels.length) {
      const t = [...el.labels].map(textOf).filter(Boolean).join(' ');
      if (t) return t;
    }
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim();
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const t = labelledBy.split(/\s+/)
        .map(id => textOf(document.getElementById(id)))
        .filter(Boolean).join(' ');
      if (t) return t;
    }
    const wrap = el.closest('label');
    if (wrap && textOf(wrap)) return textOf(wrap);
    let sib = el.previousElementSibling;
    while (sib) {
      const t = textOf(sib);
      if (t) return t;
      sib = sib.previousElementSibling;
    }
    const parent = el.parentElement;
    if (parent) {
      const own = [...parent.childNodes]
        .filter(n => n.nodeType === Node.TEXT_NODE)
        .map(n => n.textContent.trim()).filter(Boolean).join(' ');
      if (own) return own;
      const prev = parent.previousElementSibling;
      if (prev && textOf(prev)) return textOf(prev);
    }
    return '';
  }

  /* 字段所在板块/分组标题（如“项目经验”“起止时间”），给大模型分组语义 */
  function getGroupTitle(el) {
    let node = el.parentElement;
    let depth = 0;
    while (node && node !== document.body && depth < 6) {
      const head = node.querySelector(HEADING_SEL);
      if (head && !head.contains(el) && !head.matches('input,select,textarea')) {
        const t = shortText(head);
        if (t && !ADD_TEXT_RE.test(t)) return t;
      }
      if (depth >= 1) {
        let sib = node.previousElementSibling;
        while (sib) {
          if (!sib.querySelector('input,select,textarea')) {
            const t = shortText(sib);
            if (t && !ADD_TEXT_RE.test(t)) return t;
          }
          sib = sib.previousElementSibling;
        }
      }
      node = node.parentElement;
      depth++;
    }
    return '';
  }

  /* ---------- 伪下拉（div 模拟 select） ---------- */

  function fakeSelectHost(el) {
    let node = el;
    let depth = 0;
    while (node && node !== document.body && depth < 5) {
      if (node.getAttribute && (node.getAttribute('role') === 'combobox' || node.getAttribute('aria-haspopup') === 'listbox')) {
        return node;
      }
      const cls = String(node.className || '');
      if (cls && cls.split(/\s+/).some(t => SELECT_TOKEN_RE.test(t))) return node;
      node = node.parentElement;
      depth++;
    }
    return null;
  }

  function findFakeSelects() {
    const out = [];
    const hosts = new Set();
    /* 把 aria-haspopup=listbox 的 div 触发器也纳入，可以覆盖 semi-design / 飞书等自定义 Select。
       fakeSelectHost 仍会通过 select/combobox/cascader 类名或 role 过滤，避免把普通菜单抓进来。 */
    for (const el of document.querySelectorAll('input[readonly], [role="combobox"], [aria-haspopup="listbox"]')) {
      if (out.length >= MAX_FAKE_SELECTS) break;
      if (!isVisible(el) || el.disabled) continue;
      const host = fakeSelectHost(el);
      if (!host || hosts.has(host)) continue;
      hosts.add(host);
      el.__host = host;
      out.push(el);
    }
    return out;
  }

  function visibleDropdownPanels() {
    return [...document.querySelectorAll('div, ul')].filter(n => {
      if (!isVisible(n)) return false;
      const cls = String(n.className || '');
      return cls && cls.split(/\s+/).some(t => PANEL_TOKEN_RE.test(t));
    });
  }

  async function openDropdown(host) {
    const before = new Set(visibleDropdownPanels());
    host.scrollIntoView({ block: 'center' });
    host.click();
    await sleep(PANEL_WAIT_MS);
    return visibleDropdownPanels().find(p => !before.has(p)) || null;
  }

  function closeDropdown() {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    /* 各组件库判定「点击外部」所监听的事件不尽相同（pointerdown/mousedown/click…），一次发全 */
    if (document.body) {
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        const Ev = type.startsWith('pointer') && typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
        document.body.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true }));
      }
    }
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  /* 关闭后验证我们打开的那个面板确实消失；仍开着则再点一次触发器 toggle（有的库只认触发器点击） */
  async function ensureDropdownClosed(host, panel) {
    closeDropdown();
    await sleep(200);
    if (!panel || !panel.isConnected || !isVisible(panel)) return;
    if (host) {
      host.click();
      await sleep(200);
    }
  }

  function readDropdownOptions(panel) {
    const items = [...panel.querySelectorAll('[role="option"], li, [class*="option"], [class*="item"], [class*="Option"], [class*="Item"]')]
      .filter(isVisible);
    const leaves = items.filter(n => !items.some(o => o !== n && n.contains(o)));
    const seen = new Set();
    return leaves
      .map(el => ({ el, text: textOf(el) }))
      .filter(o => o.text && o.text.length <= 50 && !seen.has(o.text) && seen.add(o.text));
  }

  async function snapshotOptions(el) {
    const panel = await openDropdown(el.__host || el);
    if (!panel) return [];
    const opts = readDropdownOptions(panel).map(o => o.text);
    await ensureDropdownClosed(el.__host || el, panel);
    return opts;
  }

  /* ---------- 字段识别 ---------- */

  function buildDescriptor(el, index) {
    const d = {
      index,
      tag: el.tagName.toLowerCase(),
      type: '',
      name: el.name || '',
      id: el.id || '',
      label: getLabel(el).slice(0, 120),
      group: getGroupTitle(el).slice(0, 30),
      placeholder: (el.getAttribute('placeholder') || '').slice(0, 80),
      required: !!el.required || el.getAttribute('aria-required') === 'true',
    };
    if (el.__host) {
      d.tag = 'div';
      d.type = 'fakeselect';
      d.options = (el.__options || []).slice(0, 60);
    } else if (el.isContentEditable) {
      d.tag = 'div';
      d.type = 'richtext';
    } else {
      d.type = el.tagName === 'INPUT' ? el.type : el.tagName.toLowerCase();
      if (el.tagName === 'SELECT') {
        d.options = [...el.options].map(o => o.text.trim()).filter(Boolean).slice(0, 60);
      }
      if (el.type === 'radio' || el.type === 'checkbox') {
        d.checked = el.checked;
      }
    }
    return d;
  }

  async function collectFields() {
    const nativeEls = [...document.querySelectorAll('input, textarea, select')]
      .filter(el => {
        if (el.disabled || el.readOnly) return false; // readonly input 交给伪下拉逻辑
        if (el.tagName === 'INPUT' && SKIP_INPUT_TYPES.has(el.type)) return false;
        return isVisible(el);
      });
    const richEls = [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""]')]
      .filter(el => isVisible(el) && !el.closest('input,textarea'));
    /* 可编辑 combobox（role=combobox 的 input）已在原生控件里，剔除避免重复采集导致
       同一字段被填两次（文本填入 + 伪下拉点选），且点选路径会留下不收起的面板 */
    const fakeEls = findFakeSelects().filter(el => !nativeEls.includes(el));

    const els = [...nativeEls, ...richEls, ...fakeEls].slice(0, MAX_FIELDS);

    /* 伪下拉选项不在此预先快照：逐个打开/关闭下拉很耗时（尤其面板不收起的站点），
       改为各模块生成前懒读取（见 startFill 批循环），让首次大模型调用尽早发出 */
    const fields = els.map((el, index) => buildDescriptor(el, index));
    assignEntryNumbers(fields);
    return { els, fields };
  }

  /* ---------- 页面上的状态徽标（填写期间含 暂停/继续/中断 控件） ---------- */

  let badgeEl = null;
  let badgeCtlWrap = null;
  let pauseBtnEl = null;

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
    document.documentElement.appendChild(badgeEl);
    return badgeEl;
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
      if (fillCtl.paused) setBadge('已暂停 · 点击「继续」恢复', 'paused');
    });
    const stopBtn = mk('中断');
    stopBtn.addEventListener('click', () => {
      if (!fillCtl) return;
      fillCtl.aborted = true;
      fillCtl.paused = false; // 解除暂停让等待中的循环尽快看到中断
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
    badge.replaceChildren(icon, label, badgeCtlWrap);
  }

  function hideBadge() {
    if (badgeEl) badgeEl.style.opacity = '0';
  }

  /* ---------- 填写控制：暂停 / 继续 / 中断（协作式，检查点生效） ---------- */

  let fillCtl = null;      // 当前填写的控制块 { paused, aborted }
  let fillRunning = false; // 同一页面同时只允许一个填写流程

  /* 暂停时挂起等待；返回 true 表示已中断（循环应立刻收尾） */
  async function waitIfPaused() {
    while (fillCtl && fillCtl.paused && !fillCtl.aborted) await sleep(200);
    return !fillCtl || fillCtl.aborted;
  }

  /* ---------- 回填 ---------- */

  /* React/Vue 受控组件必须用原生 setter，否则框架 state 会覆盖填进去的值 */
  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT' ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function fillSelect(el, value) {
    const opts = [...el.options]
      .filter(o => !o.disabled && norm(o.text) && !/^(请选择|请选择一项|select)/.test(norm(o.text)))
      .map(o => ({ el: o, text: o.text, value: o.value }));
    const match = matchOption(opts, value);
    if (!match) return false;
    setNativeValue(el, match.el.value);
    return el.value === match.el.value;
  }

  function fillCheckable(el, value) {
    const truthy = /^(true|1|yes|y|是|对|选中|勾选)$/i.test(String(value).trim());
    if (el.type === 'radio') {
      if (truthy && !el.checked) el.click();
      return truthy;
    }
    if (truthy !== el.checked) el.click();
    return true;
  }

  /* contenteditable 富文本：execCommand 触发编辑器自己的输入监听 */
  function fillRichText(el, value) {
    el.focus();
    const sel = window.getSelection();
    sel.selectAllChildren(el);
    let ok = false;
    try { ok = document.execCommand('insertText', false, value); } catch { /* 降级 */ }
    if (!ok) el.innerText = value;
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
    return (el.innerText || '').trim().length > 0;
  }

  async function fillFakeSelect(el, value) {
    const host = el.__host || el;
    const panel = await openDropdown(host);
    if (!panel) return false;
    const opts = readDropdownOptions(panel);
    const match = matchOption(opts, value);
    if (!match) {
      await ensureDropdownClosed(host, panel);
      return false;
    }
    match.el.click();
    await sleep(150);
    await ensureDropdownClosed(host, panel); // 兜底收回面板：多选/点选项不自动关面板的组件库
    return true;
  }

  async function fillOne(el, field, value) {
    if (field.type === 'radio' || field.type === 'checkbox') return fillCheckable(el, value);
    if (field.type === 'richtext') return fillRichText(el, value);
    if (field.type === 'fakeselect') return fillFakeSelect(el, value);
    if (el.tagName === 'SELECT') return fillSelect(el, value);
    setNativeValue(el, value);
    return !!el.value;
  }

  /* 已有内容的字段默认跳过（勾选“覆盖已有内容”时除外） */
  function hasExistingValue(el, field) {
    if (field.type === 'radio' || field.type === 'checkbox' || field.type === 'fakeselect') return false;
    if (field.type === 'richtext') return (el.innerText || '').trim().length > 0;
    return !!(el.value && String(el.value).trim());
  }

  /* ---------- 「添加」按钮检测与条目规划 ---------- */

  /* 招聘站的添加按钮常是 span/div + cursor:pointer，不只 button/a */
  function findAddButtons() {
    return [...document.querySelectorAll('button, a, span, div, i, [role="button"], input[type="button"]')]
      .filter(el => {
        if (el.disabled || !isVisible(el)) return false;
        const raw = el.tagName === 'INPUT' ? (el.value || '').trim() : textOf(el);
        // 去掉括号补充说明，例如「添加教育经历（最多 5 条）」
        const t = raw.replace(/[（(].*?[）)]/g, '').trim();
        if (!isAddButtonText(t)) return false;
        // 避免容器因子节点文本命中：如果它内部还有 button/role=button 等真正可点击元素，则跳过
        if (el.querySelector('button, a[role="button"], [role="button"]')) return false;
        return /^(BUTTON|A|INPUT)$/.test(el.tagName)
          || el.getAttribute('role') === 'button'
          || !!el.onclick
          || getComputedStyle(el).cursor === 'pointer';
      });
  }

  function getSectionTitle(container, btn) {
    const t = getGroupTitle(btn);
    if (t) return t;
    // 容器内第一个「非表单、非添加按钮」的短文本，通常就是板块标题
    const nodes = container.querySelectorAll('*');
    for (let i = 0; i < Math.min(nodes.length, 60); i++) {
      const n = nodes[i];
      if (n === btn || n.contains(btn)) continue;
      if (n.querySelector('input,select,textarea')) continue;
      if ([...n.children].some(c => textOf(c))) continue; // 只看叶级
      const t = shortText(n);
      if (t && !ADD_TEXT_RE.test(t)) return t;
    }
    return '';
  }

  function findAddableSections(fields, els) {
    const buttons = findAddButtons();
    const seen = new Set();
    const sections = [];
    for (const btn of buttons) {
      // 向上找「同时包含按钮和至少一个已采集字段」的最近容器
      let container = btn.parentElement;
      let depth = 0;
      while (container && depth < 6 && !els.some(f => container.contains(f))) {
        container = container.parentElement;
        depth++;
      }
      if (!container || seen.has(container)) continue;
      seen.add(container);
      const memberLabels = fields
        .filter((f, j) => container.contains(els[j]))
        .map(f => f.label || f.name || f.placeholder)
        .filter(Boolean)
        .slice(0, 12);
      if (!memberLabels.length) continue;
      sections.push({
        section: `s${sections.length}`,
        buttonText: (textOf(btn) || btn.value || '').slice(0, 30),
        sectionTitle: getSectionTitle(container, btn),
        currentFields: memberLabels,
        _btn: btn,
      });
      if (sections.length >= MAX_SECTIONS) break;
    }
    return sections;
  }

  /* ---------- 主流程 ---------- */

  async function startFill(refill) {
    if (fillRunning) return { ok: false, error: 'BUSY', detail: '填写正在进行中，可在页面右上角暂停或中断' };
    fillRunning = true;
    fillCtl = { paused: false, aborted: false };
    showBadgeControls(true);
    let filled = 0;
    let existing = 0;
    const skipped = [];
    const failedModules = [];
    let total = 0;
    const abortedResult = () => ({
      ok: true, aborted: true, filled, total, skipped, existing, requiredEmpty: 0, failedModules,
    });
    try {
      let { els, fields } = await collectFields();
      if (!fields.length) return { ok: false, error: 'NO_FIELDS' };
      total = fields.length;
      setBadge(`识别 ${fields.length} 个字段`);

      /* 1) 检测「添加」按钮，让大模型按简历段数判断需要补几组 */
      const sections = findAddableSections(fields, els);
      if (sections.length) {
        setBadge('规划经历条目…');
        const plan = await chrome.runtime.sendMessage({
          type: 'PLAN_ENTRIES',
          url: location.href,
          title: document.title,
          sections: sections.map(({ section, buttonText, sectionTitle, currentFields }) => (
            { section, buttonText, sectionTitle, currentFields }
          )),
        });
        if (await waitIfPaused()) throw { __aborted: true };
        if (plan?.ok && plan.addClicks) {
          let added = false;
          for (const s of sections) {
            const clicks = Math.min(MAX_CLICKS_PER_SECTION, Math.max(0, parseInt(plan.addClicks[s.section], 10) || 0));
            for (let c = 0; c < clicks; c++) {
              if (await waitIfPaused()) throw { __aborted: true };
              setBadge(`添加：${s.sectionTitle || s.buttonText}`);
              s._btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
              await sleep(300);
              s._btn.click();
              added = true;
              await sleep(CLICK_WAIT_MS);
            }
          }
          if (added) {
            ({ els, fields } = await collectFields()); // 重新识别新出现的字段
            total = fields.length;
          }
        }
      }

      /* 2) 按模块分批：每批一次大模型调用，生成完立即回填，再处理下一批。
         批内字段少、语义集中，降低跨模块张冠李戴的概率；单批失败不影响其他模块。 */
      const batches = OB.chunkFieldsByGroup(fields);
      const elOf = new Map(fields.map((f, i) => [f, els[i]]));

      for (let b = 0; b < batches.length; b++) {
        if (await waitIfPaused()) throw { __aborted: true };
        const batch = batches[b];
        const moduleName = (batch.find(f => f.group) || {}).group || '基本信息';

        /* 懒读取本批伪下拉的选项：只在该模块生成前打开一次，免去填写前的全量预读 */
        for (const field of batch) {
          if (field.type !== 'fakeselect') continue;
          const el = elOf.get(field);
          if (!el || el.__options) continue;
          setBadge(`读取「${moduleName}」下拉选项…`);
          el.__options = await snapshotOptions(el).catch(() => []);
          field.options = el.__options.slice(0, 60);
        }
        if (await waitIfPaused()) throw { __aborted: true };

        setBadge(`生成「${moduleName}」(${b + 1}/${batches.length})…`);
        const resp = await chrome.runtime.sendMessage({
          type: 'GENERATE_FILL',
          url: location.href,
          title: document.title,
          fields: batch,
        });
        if (await waitIfPaused()) throw { __aborted: true }; // 生成期间点了暂停/中断
        if (!resp || !resp.ok) {
          /* 配置类错误每批都会同样失败，直接中断；其余记为失败模块，继续下一批 */
          if (!resp || resp.error === 'NO_API_KEY' || resp.error === 'NO_RESUME') {
            setBadge('生成失败', 'error');
            setTimeout(hideBadge, 5000);
            return resp || { ok: false, error: 'NO_RESPONSE' };
          }
          failedModules.push(moduleName);
          continue;
        }

        /* 3) 批内逐个可见地回填：滚动到字段 → 蓝色脉冲 → 填入 → 绿色描边 */
        const values = resp.values || {};
        const toFill = batch
          .map(field => ({ field, el: elOf.get(field), raw: values[String(field.index)] }))
          .filter(x => x.el && x.raw != null && String(x.raw).trim() !== '');
        let k = 0;
        for (const { field, el, raw } of toFill) {
          if (await waitIfPaused()) throw { __aborted: true };
          const label = field.label || field.name || field.placeholder || `字段 ${field.index}`;
          if (!el.isConnected) { skipped.push(label); continue; }
          if (!refill && hasExistingValue(el, field)) { existing++; continue; }
          k++;
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.remove('ob-filled');
          el.classList.add('ob-filling');
          setBadge(`填写「${moduleName}」${k}/${toFill.length} · ${label}`);
          await sleep(FILL_DELAY_MS);

          const v = validateValue(field, raw);
          if (v == null) {
            el.classList.remove('ob-filling');
            el.classList.add('ob-warn');
            skipped.push(`${label}（值不合法）`);
            continue;
          }
          const ok = await fillOne(el, field, v);
          if (ok) {
            filled++;
            el.classList.remove('ob-filling');
            el.classList.add('ob-filled');
          } else {
            el.classList.remove('ob-filling');
            skipped.push(label);
          }
          await sleep(60);
        }
      }

      /* 4) 收尾前兜底：可编辑 combobox 输入等路径可能留下未收起的面板 */
      closeDropdown();

      /* 5) 收尾：必填但仍空的字段标黄提醒 */
      let requiredEmpty = 0;
      fields.forEach((field, i) => {
        if (!field.required) return;
        const el = els[i];
        if (!el.isConnected) return;
        let empty;
        if (field.type === 'richtext') empty = !(el.innerText || '').trim();
        else if (field.type === 'radio') {
          empty = el.name
            ? ![...document.querySelectorAll(`input[type="radio"][name="${CSS.escape(el.name)}"]`)].some(r => r.checked)
            : !el.checked;
        } else if (field.type === 'checkbox') empty = !el.checked;
        else if (field.type === 'fakeselect') empty = false; // 伪下拉无可靠判空手段
        else empty = !(el.value && String(el.value).trim());
        if (empty) {
          requiredEmpty++;
          el.classList.add('ob-warn');
        }
      });

      setBadge(`已填 ${filled} 项${requiredEmpty ? ` · ${requiredEmpty} 个必填待补` : ''}${failedModules.length ? ` · ${failedModules.length} 个模块生成失败` : ''}`, failedModules.length ? 'error' : 'done');
      setTimeout(hideBadge, 8000);
      return { ok: true, filled, total: fields.length, skipped, existing, requiredEmpty, failedModules };
    } catch (e) {
      if (e && e.__aborted) {
        setBadge(`已中断 · 已填 ${filled} 项`, 'done');
        setTimeout(hideBadge, 8000);
        return abortedResult();
      }
      throw e;
    } finally {
      showBadgeControls(false);
      fillCtl = null;
      fillRunning = false;
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type !== 'RESUME_FILL_START') return undefined;
    startFill(!!msg.refill)
      .then(sendResponse)
      .catch(err => {
        setBadge('中断', 'error');
        setTimeout(hideBadge, 5000);
        sendResponse({ ok: false, error: 'FILL_FAILED', detail: String(err?.message || err) });
      });
    return true; // 异步响应
  });
})();
