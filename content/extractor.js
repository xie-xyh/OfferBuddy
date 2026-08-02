/* OfferBuddy — content/extractor.js：字段识别与 descriptor 构建（挂 globalThis.OBC.extractor）
   两条采集路径：
   1) 适配器路径：站点适配器输出统一结构 { site, module, entry, field, part, type, options, el }，
      由 descriptorFromItem 转成 background prompt 约定的字段 descriptor；
   2) 通用路径（fallback）：原生控件 + contenteditable 富文本 + 伪下拉。
   伪下拉的打开/读取/关闭、快照选项等基础函数也在这里。 */

(function () {
  const OBC = (globalThis.OBC = globalThis.OBC || {});
  const U = OBC.utils;
  const OB = globalThis.OB || {};
  const assignEntryNumbers = OB.assignEntryNumbers || (f => f);
  const log = globalThis.OBLog
    ? globalThis.OBLog.createLogger('extractor')
    : { debug() {}, info() {}, warn() {}, error() {} };

  const MAX_FIELDS = 120;
  const MAX_FAKE_SELECTS = 10;
  const PANEL_WAIT_MS = 350;
  const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'image', 'reset', 'file', 'password']);
  /* 类名 token 形如 el-select / ant-select-selector / select__trigger，排除 selected 之类 */
  const SELECT_TOKEN_RE = /(^|[-_])select([-_]|$)|combobox|cascader/i;
  const PANEL_TOKEN_RE = /dropdown|popover|popper|menu|cascader|(^|[-_])select([-_]|$)/i;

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
      if (!U.isVisible(el) || el.disabled) continue;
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
      if (!U.isVisible(n)) return false;
      const cls = String(n.className || '');
      return cls && cls.split(/\s+/).some(t => PANEL_TOKEN_RE.test(t));
    });
  }

  async function openDropdown(host) {
    const before = new Set(visibleDropdownPanels());
    host.scrollIntoView({ block: 'center' });
    host.click();
    await U.sleep(PANEL_WAIT_MS);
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
    await U.sleep(200);
    if (!panel || !panel.isConnected || !U.isVisible(panel)) return;
    if (host) {
      host.click();
      await U.sleep(200);
    }
  }

  function readDropdownOptions(panel) {
    const items = [...panel.querySelectorAll('[role="option"], li, [class*="option"], [class*="item"], [class*="Option"], [class*="Item"]')]
      .filter(U.isVisible);
    const leaves = items.filter(n => !items.some(o => o !== n && n.contains(o)));
    const seen = new Set();
    return leaves
      .map(el => ({ el, text: U.textOf(el) }))
      .filter(o => o.text && o.text.length <= 50 && !seen.has(o.text) && seen.add(o.text));
  }

  async function snapshotOptions(el) {
    const t0 = Date.now();
    const panel = await openDropdown(el.__host || el);
    if (!panel) {
      log.debug('伪下拉选项快照', { options: 0, ms: Date.now() - t0, reason: '面板未打开' });
      return [];
    }
    const opts = readDropdownOptions(panel).map(o => o.text);
    await ensureDropdownClosed(el.__host || el, panel);
    log.debug('伪下拉选项快照', { options: opts.length, ms: Date.now() - t0 });
    return opts;
  }

  /* ---------- descriptor 构建 ---------- */

  function buildDescriptor(el, index) {
    const d = {
      index,
      tag: el.tagName.toLowerCase(),
      type: '',
      name: el.name || '',
      id: el.id || '',
      label: U.getLabel(el).slice(0, 120),
      group: U.getGroupTitle(el).slice(0, 30),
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

  /* 复合字段的 part → label 后缀（如「起止时间（开始）」「毕业时间（年）」） */
  const PART_LABEL = { start: '开始', end: '结束', year: '年', month: '月' };

  /* 适配器统一输出 { site, module, entry, field, part, type, options, el } → descriptor。
     产物与 buildDescriptor 同构，background 的 prompt 契约不变。 */
  function descriptorFromItem(item, index) {
    const el = item.el;
    const tag = (el.tagName || 'div').toLowerCase();
    const partSuffix = item.part ? `（${PART_LABEL[item.part] || item.part}）` : '';
    const d = {
      index,
      tag,
      type: item.type || (tag === 'input' ? (el.type || 'text') : tag),
      name: item.name || el.name || '',
      id: item.id || el.id || '',
      label: ((item.field || '') + partSuffix).slice(0, 120),
      group: (item.module || '').slice(0, 30),
      placeholder: ((el.getAttribute && el.getAttribute('placeholder')) || '').slice(0, 80),
      required: item.required != null
        ? !!item.required
        : (!!el.required || (el.getAttribute && el.getAttribute('aria-required')) === 'true'),
    };
    d.part = item.part || '';
    if (d.type === 'fakeselect' || d.type === 'customradio') {
      /* customradio：自定义单选组（role=radio / radio 类名选项），选项文本来自适配器静态读取 */
      d.tag = 'div';
      d.options = (item.options || el.__options || []).slice(0, 60);
    } else if (d.type === 'richtext') {
      d.tag = 'div';
    } else if (tag === 'select' && el.options) {
      d.options = [...el.options].map(o => (o.text || '').trim()).filter(Boolean).slice(0, 60);
    }
    if (d.type === 'radio' || d.type === 'checkbox') d.checked = !!el.checked;
    if (item.entry != null) d.entry = item.entry;
    return d;
  }

  /* ---------- 字段采集 ---------- */

  /* adapter 可为 null（未知站点走通用识别）；适配器提取为空时也自动落回通用路径 */
  async function collectFields(adapter) {
    if (adapter && typeof adapter.extract === 'function') {
      let items = [];
      try {
        items = adapter.extract({ doc: document, host: location.hostname }) || [];
      } catch { /* 适配器异常不阻断通用识别 */ items = []; }
      if (items.length) {
        const capped = items.slice(0, MAX_FIELDS);
        const els = capped.map(it => it.el);
        const fields = capped.map((it, i) => descriptorFromItem(it, i));
        /* 适配器已给出 entry（飞书/Moka）时信任它；否则（智业）用通用规则按重复标号 */
        if (!capped.some(it => it.entry != null)) assignEntryNumbers(fields);
        return { els, fields };
      }
    }

    const nativeEls = [...document.querySelectorAll('input, textarea, select')]
      .filter(el => {
        if (el.disabled || el.readOnly) return false; // readonly input 交给伪下拉逻辑
        if (el.tagName === 'INPUT' && SKIP_INPUT_TYPES.has(el.type)) return false;
        return U.isVisible(el);
      });
    const richEls = [...document.querySelectorAll('[contenteditable="true"], [contenteditable=""]')]
      .filter(el => U.isVisible(el) && !el.closest('input,textarea'));
    /* 可编辑 combobox（role=combobox 的 input）已在原生控件里，剔除避免重复采集导致
       同一字段被填两次（文本填入 + 伪下拉点选），且点选路径会留下不收起的面板 */
    const fakeEls = findFakeSelects().filter(el => !nativeEls.includes(el));

    const els = [...nativeEls, ...richEls, ...fakeEls].slice(0, MAX_FIELDS);

    /* 伪下拉选项不在此预先快照：逐个打开/关闭下拉很耗时（尤其面板不收起的站点），
       改为各模块生成前懒读取（见 content.js 批循环），让首次大模型调用尽早发出 */
    const fields = els.map((el, index) => buildDescriptor(el, index));
    assignEntryNumbers(fields);
    return { els, fields };
  }

  OBC.extractor = {
    collectFields,
    buildDescriptor,
    descriptorFromItem,
    findFakeSelects,
    fakeSelectHost,
    openDropdown,
    closeDropdown,
    ensureDropdownClosed,
    readDropdownOptions,
    snapshotOptions,
  };
})();
