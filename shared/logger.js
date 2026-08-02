/* OfferBuddy — 全链路日志（UMD 纯逻辑模块）
   浏览器：挂到 globalThis.OBLog（background / content / options 共用）
   Node：module.exports（tests/ 直接 require）
   用途：排查「执行慢、填写不准」。只记录长度/数量/错误码/耗时，
   严禁写入 API Key、简历正文等敏感内容（调用方约束）。
   存储：内存环形缓冲（300 条，超出丢最旧）+ 镜像 console
   + 有 chrome.storage.local 时防抖持久化到 key obLogs（读-改-写，竞态可接受）。 */

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.OBLog = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_ENTRIES = 300;
  const STORAGE_KEY = 'obLogs';
  const FLUSH_DEBOUNCE_MS = 800;

  const buffer = [];   // 内存环形缓冲
  let pending = [];    // 待落盘的条目
  let flushTimer = null;
  let mirror = true;   // 是否镜像到 console（测试可关闭）

  function storage() {
    try {
      return (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) || null;
    } catch {
      return null;
    }
  }

  const pad = (n, w) => String(n).padStart(w, '0');

  function stringify(data) {
    if (typeof data === 'string') return data;
    try { return JSON.stringify(data); } catch { return String(data); }
  }

  /* 单行文本：[HH:MM:SS.mmm][LEVEL][tag] msg data */
  function format(entry) {
    const d = new Date(entry.ts);
    const time = `${pad(d.getHours(), 2)}:${pad(d.getMinutes(), 2)}:${pad(d.getSeconds(), 2)}.${pad(d.getMilliseconds(), 3)}`;
    const data = entry.data === undefined ? '' : ` ${stringify(entry.data)}`;
    return `[${time}][${String(entry.level).toUpperCase()}][${entry.tag}] ${entry.msg}${data}`;
  }

  function append(level, tag, msg, data) {
    const entry = { ts: Date.now(), level, tag: String(tag), msg: String(msg) };
    if (data !== undefined) entry.data = data;
    buffer.push(entry);
    if (buffer.length > MAX_ENTRIES) buffer.splice(0, buffer.length - MAX_ENTRIES);
    if (mirror) {
      const fn = level === 'debug' ? 'debug' : level;
      try { (console[fn] || console.log).call(console, format(entry)); } catch { /* console 不可用则跳过 */ }
    }
    pending.push(entry);
    scheduleFlush();
  }

  function createLogger(tag) {
    return {
      debug: (msg, data) => append('debug', tag, msg, data),
      info: (msg, data) => append('info', tag, msg, data),
      warn: (msg, data) => append('warn', tag, msg, data),
      error: (msg, data) => append('error', tag, msg, data),
    };
  }

  /* 防抖读-改-写持久化；无 chrome 环境（Node 测试）直接跳过 */
  function scheduleFlush() {
    if (!storage()) return;
    if (flushTimer) return;
    flushTimer = setTimeout(flush, FLUSH_DEBOUNCE_MS);
  }

  async function flush() {
    flushTimer = null;
    const st = storage();
    if (!st || !pending.length) { pending = []; return; }
    const batch = pending;
    pending = [];
    try {
      const obj = await st.get(STORAGE_KEY);
      const old = Array.isArray(obj && obj[STORAGE_KEY]) ? obj[STORAGE_KEY] : [];
      await st.set({ [STORAGE_KEY]: old.concat(batch).slice(-MAX_ENTRIES) });
    } catch { /* 存储失败不影响主流程 */ }
  }

  function entries() {
    return buffer.slice();
  }

  /* 清内存缓冲 + 待写队列 + storage */
  async function clear() {
    buffer.length = 0;
    pending = [];
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    const st = storage();
    if (st) {
      try { await st.remove(STORAGE_KEY); } catch { /* 忽略 */ }
    }
  }

  return {
    createLogger,
    entries,
    clear,
    format,
    MAX_ENTRIES,
    STORAGE_KEY,
    /* 测试用：关闭 console 镜像 / 强制落盘 */
    _setMirror(on) { mirror = !!on; },
    _flush: flush,
  };
});
