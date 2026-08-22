/* OfferBuddy — 共享纯逻辑（UMD）
   浏览器：挂到 globalThis.OB（content/background/options 通过它引用）
   Node：module.exports（tests/ 直接 require）
   约定：只放不依赖 DOM / chrome API 的纯函数，保证可测试。 */

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.OB = Object.assign(root.OB || {}, factory());
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const norm = s => (s || '').trim().toLowerCase();
  const digitsOf = s => (String(s).match(/\d+/g) || []).join('');

  /* “＋ 添加”“添加教育经历”“新增一条工作经历” 都命中（经历类关键词可连续出现） */
  const ADD_TEXT_RE = /^[+＋]?\s*(添加|新增)(?:\s*(?:一段|一条|一项|个))?(?:\s*(?:教育|学历|工作|实习|实践|项目|经历|经验|履历|证书|语言))*\s*$/;

  /* 招聘站「添加」按钮常带图标字体（私有区字符 \ueXXX）或符号前缀，
     先剥离开头的非文字字符（图标/符号/空白）再匹配文本本身 */
  const cleanLeadingIcons = t => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '');
  const isAddButtonText = t => {
    const c = cleanLeadingIcons(t);
    return !!c && c.length <= 15 && ADD_TEXT_RE.test(c);
  };

  /* 选项匹配：精确 → 包含 → 数字（年龄/年限/年月等）。
     表格选择器可把每个单元格放入 aliases，匹配任意一格但仍点击整行。 */
  function matchOption(options, value) {
    const v = norm(value);
    const termsOf = o => [o.text, o.value, ...(Array.isArray(o.aliases) ? o.aliases : [])]
      .filter(x => x != null && norm(x));
    let match = options.find(o => termsOf(o).some(term => norm(term) === v));
    if (!match) {
      match = options.find(o => termsOf(o).some(term => {
        const t = norm(term);
        return t.includes(v) || v.includes(t);
      }));
    }
    if (!match) {
      const vd = digitsOf(value);
      if (vd) {
        match = options.find(o => digitsOf(o.text) === vd)
          || options.find(o => norm(o.text).startsWith(String(parseInt(vd, 10))));
      }
    }
    return match || null;
  }

  /* 兼容 "1995年6月"、"1995/6/3"、"1995-06" 等写法 → 浏览器要求的格式 */
  function normalizeDateValue(value, type) {
    const m = String(value).match(/(\d{4})\s*[年\/.\-]\s*(\d{1,2})\s*(?:[月\/.\-]\s*(\d{1,2})\s*日?)?/);
    if (!m) return null;
    const y = m[1];
    const mo = m[2].padStart(2, '0');
    if (type === 'month') return `${y}-${mo}`;
    const d = (m[3] || '1').padStart(2, '0');
    return `${y}-${mo}-${d}`;
  }

  /* 按字段类型做本地校验与格式化，不合法返回 null */
  function validateValue(field, rawValue) {
    const v = String(rawValue).trim();
    if (!v) return null;
    switch (field.type) {
      case 'email':
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
      case 'tel':
        return /^[+\d][\d\s\-()]{4,19}$/.test(v) ? v : null;
      case 'url':
        return /^(https?:\/\/)?[^\s]+\.[^\s]{2,}$/.test(v) ? v : null;
      case 'number': {
        const m = v.match(/-?\d+(\.\d+)?/);
        return m ? m[0] : null;
      }
      case 'date':
      case 'month':
        return normalizeDateValue(v, field.type) || (/^\d{4}-\d{2}(-\d{2})?$/.test(v) ? v : null);
      default:
        return v;
    }
  }

  /* 把带索引的字段 name 归一化，例如 experience[0].school、edu.1.name、work_0_title
     都视为同一段经历的同一类字段，避免因为后端给每个条目起了不同 name 而漏标 entry。 */
  function normalizeFieldName(name) {
    return String(name || '')
      .replace(/\[\d+\]/g, '[]')           // experience[0] → experience[]
      .replace(/\.(\d+)\./g, '.*.')        // edu.1.name → edu.*.name
      .replace(/_(\d+)_/g, '_*_')          // work_0_title → work_*_title
      .replace(/\.(\d+)$/g, '.*')          // edu.1 → edu.*
      .replace(/_(\d+)$/g, '_*');          // work_0 → work_*
  }

  /* 同 group 下同名字段出现多次 → 视为多段经历，给字段标 entry（第几段） */
  function assignEntryNumbers(fields) {
    const keyOf = d => `${d.group}|${d.label || d.placeholder || normalizeFieldName(d.name) || d.type}`;
    const occ = {};
    fields.forEach(d => { const k = keyOf(d); occ[k] = (occ[k] || 0) + 1; d.entry = occ[k]; });
    const max = {};
    fields.forEach(d => { const k = keyOf(d); max[k] = Math.max(max[k] || 0, d.entry); });
    const dupGroups = new Set();
    fields.forEach(d => { if (d.group && max[keyOf(d)] > 1) dupGroups.add(d.group); });
    fields.forEach(d => { if (!dupGroups.has(d.group)) delete d.entry; });
    return fields;
  }

  /* 分模块切批：连续同 group 字段为一批；连续无 group 字段合为一批（多为基本信息区）；
     超 maxSize 的批按顺序再切。返回字段引用的二维数组，保留原始 index，不做拷贝。 */
  function chunkFieldsByGroup(fields, maxSize = 30) {
    const runs = [];
    let cur = [];
    let curGroup = null;
    for (const f of fields || []) {
      const g = f.group || null;
      if (cur.length && g !== curGroup) {
        runs.push(cur);
        cur = [];
      }
      cur.push(f);
      curGroup = g;
    }
    if (cur.length) runs.push(cur);
    const out = [];
    for (const run of runs) {
      for (let i = 0; i < run.length; i += maxSize) out.push(run.slice(i, i + maxSize));
    }
    return out;
  }

  /* 从模型输出中提取首个 JSON 对象；非对象（数组/标量/垃圾文本）返回 null */
  function parseJsonObject(text) {
    try {
      const v = JSON.parse(text);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch { /* 继续尝试从文本中提取 */ }
    const m = String(text).match(/\{[\s\S]*\}/);
    if (m) {
      try {
        const v = JSON.parse(m[0]);
        if (v && typeof v === 'object' && !Array.isArray(v)) return v;
      } catch { /* 放弃 */ }
    }
    return null;
  }

  /* 悬浮简历按钮开关：未设置过（undefined）默认开启，仅显式 false 关闭 */
  const isResumeFabEnabled = v => v !== false;

  /* 悬浮按钮位置钳制：始终留在视口内（size 为按钮边长，margin 为最小边距） */
  function clampFabPos(x, y, vw, vh, size = 40, margin = 4) {
    const cx = Math.min(Math.max(Number(x) || 0, margin), Math.max(margin, vw - size - margin));
    const cy = Math.min(Math.max(Number(y) || 0, margin), Math.max(margin, vh - size - margin));
    return { x: Math.round(cx), y: Math.round(cy) };
  }

  /* 按页面保存悬浮组件的滚动位置，并按更新时间淘汰旧页面。
     纯函数便于内容脚本在写 storage 前先同步更新内存缓存。 */
  function updatePageScrollCache(input, pageKey, state, limit = 50, now = Date.now()) {
    const cache = input && typeof input === 'object' && !Array.isArray(input) ? { ...input } : {};
    const key = String(pageKey || '');
    if (!key) return cache;
    const pos = value => {
      const n = Number(value);
      return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
    };
    cache[key] = {
      resumePreview: pos(state?.resumePreview),
      resumeEditor: pos(state?.resumeEditor),
      chat: pos(state?.chat),
      updatedAt: Number.isFinite(Number(now)) ? Number(now) : Date.now(),
    };
    const max = Math.max(1, Math.floor(Number(limit) || 50));
    const entries = Object.entries(cache);
    if (entries.length <= max) return cache;
    entries.sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0));
    return Object.fromEntries(entries.slice(0, max));
  }

  /* 拼装 GENERATE_FILL 的 userMessage：简历 + 可选补充资料 + 可选附加指令 + 字段 JSON。
     profileNotes 是用户确认过的简历外成稿（自我介绍/游戏经历等），与简历同为填写依据；
     空段落整体省略，与原先 hand-rolled 拼装的结果保持一致。 */
  function buildFillUserMessage({ title, url, resumeMd, extraInstructions, profileNotes, fieldsJson } = {}) {
    const extra = (extraInstructions || '').trim();
    const notes = (profileNotes || '').trim();
    return [
      `【目标网页】${title || ''}（${url || ''}）`,
      '',
      '【我的简历 Markdown】',
      resumeMd || '',
      '',
      notes ? `【补充资料】（用户确认的简历外成稿，与简历同为填写依据）\n${notes}\n` : '',
      extra ? `【附加填写指令】\n${extra}\n` : '',
      '【网页表单字段 JSON】',
      fieldsJson || '',
      '',
      '请返回 JSON：{ "字段序号": "要填写的值" }',
    ].filter(line => line !== '').join('\n');
  }

  /* 拼装 CHAT_STREAM 的 userMessage：简历 + 可选补充资料/附加指令 + 最近对话记录。
     对话历史截最近 20 条（约 10 轮）、单条截 4000 字，防止 token 膨胀。 */
  function buildChatUserMessage({ title, url, resumeMd, profileNotes, extraInstructions, history } = {}) {
    const notes = (profileNotes || '').trim();
    const extra = (extraInstructions || '').trim();
    const lines = (Array.isArray(history) ? history : [])
      .slice(-20)
      .map(m => `${m && m.role === 'user' ? '我' : '助手'}：${String(m && m.content || '').slice(0, 4000)}`);
    return [
      `【当前网页】${title || ''}（${url || ''}）`,
      '',
      '【我的简历 Markdown】',
      resumeMd || '',
      '',
      notes ? `【补充资料】\n${notes}\n` : '',
      extra ? `【附加填写指令】\n${extra}\n` : '',
      '【对话记录】',
      ...lines,
      '',
      '请回复对话记录中的最后一条消息。',
    ].filter(line => line !== '').join('\n');
  }

  /* 解析一行 SSE 数据（OpenAI 兼容流式返回）。
     返回 { delta: string }（增量文本，可为空串）| { done: true } | null（非数据行/无法解析） */
  function parseSseDataLine(line) {
    const l = String(line || '').trim();
    if (!l.startsWith('data:')) return null;
    const data = l.slice(5).trim();
    if (data === '[DONE]') return { done: true };
    try {
      const json = JSON.parse(data);
      const delta = json?.choices?.[0]?.delta?.content;
      return typeof delta === 'string' ? { delta } : null;
    } catch {
      return null;
    }
  }

  /* 已下架/更名的旧模型 ID → 新 ID */
  const LEGACY_MODEL_MAP = {
    'deepseek-chat': 'deepseek-v4-flash',
    'deepseek-reasoner': 'deepseek-v4-pro',
  };
  const resolveModel = m => LEGACY_MODEL_MAP[m] || m;

  /* 把设置页当前表单统一转换为 storage patch，供保存/测试/上传三条路径复用 */
  function buildApiStoragePatch({ provider, apiKeys, apiKey, baseUrl, model, allowEmptyKey = false } = {}) {
    const providerId = String(provider || '').trim();
    const key = String(apiKey || '').trim();
    const url = String(baseUrl || '').trim().replace(/\/+$/, '');
    const modelId = String(model || '').trim();
    if (!providerId || (!allowEmptyKey && !key) || !url || !modelId) return null;
    const savedKeys = apiKeys && typeof apiKeys === 'object' && !Array.isArray(apiKeys) ? apiKeys : {};
    return {
      provider: providerId,
      apiKeys: { ...savedKeys, [providerId]: key },
      baseUrl: url,
      model: modelId,
    };
  }

  /* storage.onChanged 到达时的文本合并策略：本地仍等于上次已读值时可安全覆盖；
     本地有未保存改动时保留当前文本并报冲突，避免跨页同步造成丢稿。 */
  function reconcileExternalTextUpdate(currentValue, loadedValue, incomingValue) {
    const current = String(currentValue || '');
    const loaded = String(loadedValue || '');
    const incoming = String(incomingValue || '');
    const applied = current === loaded || current === incoming;
    return {
      value: applied ? incoming : current,
      baseline: incoming,
      applied,
      conflict: !applied,
    };
  }

  /* Markdown textarea 的 Tab 编辑。无选区时在光标处插入缩进，Shift+Tab 反缩进；
     有选区时对覆盖的完整行统一缩进，返回更新后的文本与选区。 */
  function applyTabEdit(input, rawStart, rawEnd, outdent = false) {
    const value = String(input || '');
    const start = Math.max(0, Math.min(value.length, Number(rawStart) || 0));
    const end = Math.max(start, Math.min(value.length, Number(rawEnd) || 0));
    if (start === end) {
      if (!outdent) {
        return {
          value: `${value.slice(0, start)}\t${value.slice(end)}`,
          selectionStart: start + 1,
          selectionEnd: start + 1,
        };
      }
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const prefix = value.slice(lineStart, start);
      const match = prefix.match(/^(?:\t| {1,4})/);
      if (!match) return { value, selectionStart: start, selectionEnd: end };
      return {
        value: value.slice(0, lineStart) + value.slice(lineStart + match[0].length),
        selectionStart: start - match[0].length,
        selectionEnd: start - match[0].length,
      };
    }

    const blockStart = value.lastIndexOf('\n', start - 1) + 1;
    let blockEnd = value.indexOf('\n', end);
    if (blockEnd < 0) blockEnd = value.length;
    const block = value.slice(blockStart, blockEnd);
    const changed = block.split('\n').map(line => outdent
      ? line.replace(/^(?:\t| {1,4})/, '')
      : `\t${line}`).join('\n');
    return {
      value: value.slice(0, blockStart) + changed + value.slice(blockEnd),
      selectionStart: blockStart,
      selectionEnd: blockStart + changed.length,
    };
  }

  return {
    norm,
    digitsOf,
    ADD_TEXT_RE,
    cleanLeadingIcons,
    isAddButtonText,
    matchOption,
    normalizeDateValue,
    validateValue,
    assignEntryNumbers,
    chunkFieldsByGroup,
    isResumeFabEnabled,
    clampFabPos,
    updatePageScrollCache,
    buildFillUserMessage,
    buildChatUserMessage,
    parseSseDataLine,
    parseJsonObject,
    LEGACY_MODEL_MAP,
    resolveModel,
    buildApiStoragePatch,
    reconcileExternalTextUpdate,
    applyTabEdit,
  };
});
