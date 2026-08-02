/* OfferBuddy — content/utils.js：DOM 基础工具（挂 globalThis.OBC.utils）
   由 popup 注入（shared/core.js 之后、其他 content 模块之前）。
   除常规 DOM 工具外，还提供 findAll / walk / elMatches / closestBy / contains
   等不依赖 querySelectorAll 复杂选择器的遍历原语——站点适配器只用这些原语，
   Node 测试即可用轻量假 DOM 驱动（见 tests/adapters.test.js）。 */

(function () {
  const OBC = (globalThis.OBC = globalThis.OBC || {});
  const OB = globalThis.OB || {};
  const ADD_TEXT_RE = OB.ADD_TEXT_RE || /^$/;

  const HEADING_SEL = 'h1,h2,h3,h4,h5,h6,legend,strong,b,[class*="title"],[class*="header"],[class*="Title"],[class*="Header"],[class*="section"],[class*="Section"],[class*="group"],[class*="Group"]';

  const sleep = ms => new Promise(r => setTimeout(r, ms));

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

  function labelTextWithoutControls(label) {
    if (!label?.cloneNode) return textOf(label);
    const clone = label.cloneNode(true);
    clone.querySelectorAll('input,textarea,select,button').forEach(control => control.remove());
    return textOf(clone);
  }

  function getLabel(el) {
    if (el.labels && el.labels.length) {
      const t = [...el.labels].map(labelTextWithoutControls).filter(Boolean).join(' ');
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
    if (wrap && labelTextWithoutControls(wrap)) return labelTextWithoutControls(wrap);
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

  /* ---------- 轻量遍历原语（适配器专用，兼容假 DOM） ---------- */

  /* 先序遍历 root（含自身），fn 返回 true 时收集 */
  function walk(root, fn) {
    if (!root) return;
    fn(root);
    for (const kid of (root.children || [])) walk(kid, fn);
  }

  function findAll(root, pred) {
    const out = [];
    walk(root, el => { if (pred(el)) out.push(el); });
    return out;
  }

  /* a 是否包含 b（含自身相等） */
  function contains(a, b) {
    let n = b;
    while (n) {
      if (n === a) return true;
      n = n.parentElement;
    }
    return false;
  }

  function clsTokens(el) {
    return String(el?.className || '').split(/\s+/).filter(Boolean);
  }

  /* 任一 class token 命中正则（re 作用在单个 token 上，避免 selected 误伤 select） */
  function hasClsToken(el, re) {
    return clsTokens(el).some(t => re.test(t));
  }

  /* CSS Modules 哈希类名匹配：token 以指定前缀开头（大小写不敏感），
     如 apply-block 命中 apply-block-KRDTLLb5hU / apply-block-title，
     sd-select 命中 sd-Select-container-D6nZH。需要排除子部件时自行组合判断。 */
  function hasClsPrefix(el, prefix) {
    const p = String(prefix || '').toLowerCase();
    if (!p) return false;
    return clsTokens(el).some(t => t.toLowerCase().startsWith(p));
  }

  /* 单复合简单选择器匹配：tag / .cls / [attr] / [attr="v"] / [class*="tok"]，
     支持逗号分组（"a, b"）。仅供适配器与测试假 DOM 使用，不支持后代组合。 */
  function elMatches(el, sel) {
    if (!el || !sel) return false;
    return String(sel).split(',').some(part => matchCompound(el, part.trim()));
  }

  function matchCompound(el, part) {
    if (!part) return false;
    let rest = part;
    const tagM = rest.match(/^[a-zA-Z][\w-]*/);
    if (tagM) {
      if ((el.tagName || '').toLowerCase() !== tagM[0].toLowerCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    const re = /\.([\w-]+)|\[\s*([\w-]+)(?:\s*([*^]?=)\s*"([^"]*)")?\s*\]/g;
    let m;
    let matched = false;
    while ((m = re.exec(rest))) {
      matched = true;
      if (m[1]) { // .cls
        if (!clsTokens(el).includes(m[1])) return false;
        continue;
      }
      const name = m[2];
      const op = m[3];
      const val = m[4];
      const attr = name.toLowerCase() === 'class'
        ? String(el.className || '')
        : (el.getAttribute ? el.getAttribute(name) : null);
      if (!op) {
        if (attr == null) return false;
      } else if (op === '=') {
        if (attr !== val) return false;
      } else if (op === '*=') {
        if (attr == null || !String(attr).includes(val)) return false;
      }
    }
    return matched || !!tagM;
  }

  /* 含自身向上找第一个满足 pred 的祖先 */
  function closestBy(el, pred) {
    let node = el;
    while (node) {
      if (pred(node)) return node;
      node = node.parentElement;
    }
    return null;
  }

  /* chrome.runtime.sendMessage 的看门狗版本：消息通道死亡或 Service Worker 未响应时，
     原生 promise 会永远 hanging，导致填写流程卡死、暂停/继续全部失效。
     超时后按 null 返回，走调用方的错误路径 graceful 收尾。
     默认 400s，覆盖 background 最坏重试时长（REQUEST_TIMEOUT_MS 120s × 3 + 退避）。 */
  function sendMessage(msg, timeoutMs = 400000) {
    return Promise.race([
      chrome.runtime.sendMessage(msg),
      new Promise(resolve => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  }

  OBC.utils = {
    sleep,
    sendMessage,
    isVisible,
    textOf,
    shortText,
    getLabel,
    getGroupTitle,
    setNativeValue,
    walk,
    findAll,
    contains,
    clsTokens,
    hasClsToken,
    hasClsPrefix,
    elMatches,
    closestBy,
    HEADING_SEL,
  };
})();
