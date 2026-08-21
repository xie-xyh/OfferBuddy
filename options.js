/* OfferBuddy — 设置页：厂商 / Key / 模型 / 简历 / 填写偏好
   Key 安全：按厂商分开存储在 chrome.storage.local（仅本机），
   页面加载不回显明文，仅在用户主动点「显示」时可见。
   厂商预设在 shared/providers.js，纯逻辑在 shared/core.js。 */

const OB = globalThis.OB;
const PROVIDERS = globalThis.OB_PROVIDERS;
const LEGACY_MODEL_MAP = OB.LEGACY_MODEL_MAP;

const $ = id => document.getElementById(id);

let apiKeys = {};          // { deepseek: 'sk-...', openai: '...' } 内存缓存，保存时统一写回
let currentProvider = 'deepseek';
let loadedResumeMd = '';
let loadedProfileNotes = '';

/* ---------- 初始化 ---------- */

async function load() {
  const cfg = await chrome.storage.local.get(['provider', 'apiKeys', 'apiKey', 'baseUrl', 'model', 'resumeMd', 'extraInstructions', 'profileNotes']);
  apiKeys = cfg.apiKeys || {};

  // 旧版本迁移：单个 apiKey → 按厂商存储
  let provider = cfg.provider;
  if (!provider) provider = (cfg.baseUrl && !cfg.baseUrl.includes('deepseek.com')) ? 'custom' : 'deepseek';
  if (cfg.apiKey && !apiKeys[provider]) {
    apiKeys[provider] = cfg.apiKey;
    await chrome.storage.local.set({ provider, apiKeys });
    await chrome.storage.local.remove('apiKey');
  }

  currentProvider = provider;
  renderProviders(provider);
  applyProvider(provider, {
    keepBaseUrl: cfg.baseUrl || undefined,
    keepModel: cfg.model || undefined,
  });
  loadedResumeMd = cfg.resumeMd || '';
  loadedProfileNotes = cfg.profileNotes || '';
  $('resume-md').value = loadedResumeMd;
  $('extra-instructions').value = cfg.extraInstructions || '';
  $('profile-notes').value = loadedProfileNotes;
  updateResumeCount();
  setResumeMode(!$('resume-md').value.trim()); // 有简历 → 预览；无简历 → 直接编辑
  refreshOverview();
  $('ver').textContent = chrome.runtime.getManifest().version;
}

/* ---------- 厂商卡片 ---------- */

function renderProviders(activeId) {
  const grid = $('provider-grid');
  grid.replaceChildren(...Object.entries(PROVIDERS).map(([id, p]) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'provider-card' + (id === activeId ? ' selected' : '');
    card.dataset.provider = id;

    const name = document.createElement('span');
    name.className = 'provider-name';
    name.textContent = p.name;
    const meta = document.createElement('span');
    meta.className = 'provider-meta';
    meta.textContent = p.models.length ? `${p.models.length} 款模型` : 'OpenAI 兼容';
    card.append(name, meta);

    card.addEventListener('click', () => {
      if (currentProvider === id) return;
      apiKeys[currentProvider] = $('api-key').value.trim(); // 暂存当前厂商的 Key
      currentProvider = id;
      applyProvider(id);
      grid.querySelectorAll('.provider-card').forEach(c => c.classList.toggle('selected', c === card));
      refreshOverview();
    });
    return card;
  }));
}

/* ---------- 厂商联动 ---------- */

/* 切换厂商：自动填 Base URL、刷新模型下拉、载入该厂商已存的 Key */
function applyProvider(id, { keepBaseUrl, keepModel } = {}) {
  const p = PROVIDERS[id] || PROVIDERS.deepseek;
  $('base-url').value = keepBaseUrl !== undefined ? keepBaseUrl : p.baseUrl;
  $('base-url').placeholder = p.baseUrl || 'https://your-api-host/v1';

  const sel = $('model');
  const customInput = $('model-custom');
  const models = [...p.models];
  const wanted = keepModel && (LEGACY_MODEL_MAP[keepModel] || keepModel);
  if (wanted && !models.includes(wanted)) models.push(wanted); // 保留用户此前保存的非候选模型

  sel.replaceChildren(...models.map(m => {
    const o = document.createElement('option');
    o.value = m;
    o.textContent = m;
    return o;
  }));

  if (models.length) {
    sel.style.display = '';
    customInput.style.display = 'none';
    sel.value = wanted || models[0];
  } else {
    // 自定义厂商：无候选，改为输入框
    sel.style.display = 'none';
    customInput.style.display = '';
    customInput.value = wanted || '';
    customInput.placeholder = '输入模型名';
  }

  $('api-key').value = apiKeys[id] || '';
}

function currentModel() {
  const el = $('model').style.display === 'none' ? $('model-custom') : $('model');
  return el.value.trim();
}

function currentApiStoragePatch({ allowEmptyKey = false } = {}) {
  const p = PROVIDERS[currentProvider] || PROVIDERS.deepseek;
  return OB.buildApiStoragePatch({
    provider: currentProvider,
    apiKeys,
    apiKey: $('api-key').value,
    baseUrl: $('base-url').value.trim() || p.baseUrl,
    model: currentModel() || p.models[0] || '',
    allowEmptyKey,
  });
}

function currentApiConfigError() {
  if (!$('api-key').value.trim()) return '请先填写 API Key';
  const p = PROVIDERS[currentProvider] || PROVIDERS.deepseek;
  if (!($('base-url').value.trim() || p.baseUrl)) return '请填写 Base URL';
  if (!(currentModel() || p.models[0])) return '请填写模型名';
  return 'API 配置不完整';
}

/* ---------- 概览卡 ---------- */

function setOv(id, text, ok) {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle('ok', ok === true);
  el.classList.toggle('warn', ok === false);
}

function refreshOverview() {
  const p = PROVIDERS[currentProvider] || PROVIDERS.deepseek;
  setOv('ov-provider', p.name);
  setOv('ov-model', currentModel() || '—');
  const hasKey = !!$('api-key').value.trim();
  setOv('ov-key', hasKey ? '已配置' : '未配置', hasKey);
  const resumeLen = $('resume-md').value.trim().length;
  setOv('ov-resume', resumeLen ? `${resumeLen} 字` : '未填写', resumeLen > 0);

  const parts = [hasKey, !!currentModel(), !!$('base-url').value.trim(), resumeLen > 0];
  const pct = Math.round(parts.filter(Boolean).length / parts.length * 100);
  $('ov-bar-fill').style.width = `${pct}%`;
}

['api-key', 'base-url', 'model', 'model-custom', 'resume-md'].forEach(id => {
  $(id).addEventListener('input', refreshOverview);
});

/* ---------- 保存 ---------- */

/* 非官方地址需要运行时主机权限才能 fetch */
async function ensureHostPermission(baseUrl) {
  try {
    const origin = new URL(baseUrl).origin + '/*';
    const has = await chrome.permissions.contains({ origins: [origin] });
    if (has) return true;
    return await chrome.permissions.request({ origins: [origin] });
  } catch {
    return false;
  }
}

async function storeApiConfig(patch, extra = {}) {
  await chrome.storage.local.set({ ...patch, ...extra });
  apiKeys = patch.apiKeys;
  refreshOverview();
}

async function persistCurrentApiConfig(extra = {}, { allowEmptyKey = false } = {}) {
  const patch = currentApiStoragePatch({ allowEmptyKey });
  if (!patch) return { ok: false, message: currentApiConfigError() };
  const granted = await ensureHostPermission(patch.baseUrl);
  if (!granted) return { ok: false, message: '未授予该接口地址的访问权限' };
  await storeApiConfig(patch, extra);
  return { ok: true, patch };
}

$('save').addEventListener('click', async () => {
  const result = await persistCurrentApiConfig({
    resumeMd: $('resume-md').value,
    extraInstructions: $('extra-instructions').value,
    profileNotes: $('profile-notes').value,
  }, { allowEmptyKey: true });
  if (!result.ok) {
    $('save-status').className = 'status error';
    $('save-status').textContent = `${result.message}，已取消保存`;
    return;
  }
  loadedResumeMd = $('resume-md').value;
  loadedProfileNotes = $('profile-notes').value;
  $('save-status').className = 'status success';
  $('save-status').textContent = '已保存 ✓';
  setTimeout(() => { $('save-status').textContent = ''; }, 2000);
});

/* 页面悬浮助手与设置页共用同一份 storage。设置页已打开时也实时刷新；
   若用户正在设置页编辑，保留未保存内容并明确提示冲突。 */
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  let synced = false;
  let conflict = false;
  if ('resumeMd' in changes) {
    const merged = OB.reconcileExternalTextUpdate(
      $('resume-md').value, loadedResumeMd, changes.resumeMd.newValue,
    );
    loadedResumeMd = merged.baseline;
    $('resume-md').value = merged.value;
    conflict ||= merged.conflict;
    synced ||= merged.applied;
    if (merged.applied) {
      updateResumeCount();
      refreshOverview();
      if (!resumeEditing) renderResumeView();
    }
  }
  if ('profileNotes' in changes) {
    const merged = OB.reconcileExternalTextUpdate(
      $('profile-notes').value, loadedProfileNotes, changes.profileNotes.newValue,
    );
    loadedProfileNotes = merged.baseline;
    $('profile-notes').value = merged.value;
    conflict ||= merged.conflict;
    synced ||= merged.applied;
  }
  if (conflict) {
    $('save-status').className = 'status error';
    $('save-status').textContent = '网页助手已更新；当前有未保存编辑，未自动覆盖';
  } else if (synced) {
    $('save-status').className = 'status success';
    $('save-status').textContent = '已同步网页助手的最新内容 ✓';
    setTimeout(() => { $('save-status').textContent = ''; }, 2500);
  }
});

/* ---------- Key 显示 / 测试连接 ---------- */

$('toggle-key').addEventListener('click', () => {
  const input = $('api-key');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  $('toggle-key').textContent = show ? '隐藏' : '显示';
});

$('test').addEventListener('click', async () => {
  const status = $('test-status');
  const patch = currentApiStoragePatch();
  if (!patch) {
    status.className = 'status error';
    status.textContent = currentApiConfigError();
    return;
  }
  const granted = await ensureHostPermission(patch.baseUrl);
  if (!granted) {
    status.className = 'status error';
    status.textContent = '未授予该接口地址的访问权限';
    return;
  }
  status.className = 'status';
  status.textContent = '测试中…';
  $('test').classList.add('loading');
  try {
    let res = await fetch(`${patch.baseUrl}/models`, { headers: { Authorization: `Bearer ${patch.apiKeys[patch.provider]}` } });
    if (res.ok) {
      await storeApiConfig(patch);
      status.className = 'status success';
      status.textContent = '连接成功，配置已保存 ✓';
      return;
    }
    if (res.status === 401 || res.status === 403) {
      status.className = 'status error';
      status.textContent = `Key 无效或无权限（HTTP ${res.status}）`;
      return;
    }
    // 部分厂商没有 /models 接口，降级为最小对话请求
    res = await fetch(`${patch.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${patch.apiKeys[patch.provider]}` },
      body: JSON.stringify({ model: patch.model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }),
    });
    if (res.ok) {
      await storeApiConfig(patch);
      status.className = 'status success';
      status.textContent = '连接成功，配置已保存 ✓';
    } else {
      status.className = 'status error';
      status.textContent = `连接失败：HTTP ${res.status}（请检查 Key / Base URL / 模型名）`;
    }
  } catch (e) {
    status.className = 'status error';
    status.textContent = `请求失败：${e?.message || e}`;
  } finally {
    $('test').classList.remove('loading');
  }
});

/* ---------- 侧栏导航：平滑滚动 + 滚动高亮 ---------- */

const navLinks = [...document.querySelectorAll('.rail-nav a')];
navLinks.forEach(a => a.addEventListener('click', e => {
  e.preventDefault();
  document.querySelector(a.getAttribute('href'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}));
const spy = new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (en.isIntersecting) {
      navLinks.forEach(a => a.classList.toggle('active', a.getAttribute('href') === `#${en.target.id}`));
    }
  });
}, { rootMargin: '-25% 0px -65% 0px' });
document.querySelectorAll('.panel[id^="sec-"]').forEach(p => spy.observe(p));

/* ---------- 简历：预览 / 编辑双模式 ---------- */

let resumeEditing = false;

/* 用 marked 渲染 + DOMPurify 消毒，简历内容只来自用户本机 */
function renderResumeView() {
  const md = $('resume-md').value.trim();
  if (md) {
    $('resume-view').innerHTML = DOMPurify.sanitize(marked.parse(md, { breaks: true }));
    $('resume-view').hidden = false;
    $('resume-empty').hidden = true;
  } else {
    $('resume-view').hidden = true;
    $('resume-empty').hidden = false;
  }
}

function setResumeMode(editing) {
  resumeEditing = editing;
  $('resume-edit').hidden = !editing;
  $('resume-view-wrap').hidden = editing;
  $('resume-toggle').textContent = editing ? '完成' : '编辑';
  if (!editing) renderResumeView();
}

/* 简历是独立文档：「完成」直接保存它，不依赖 API 配置、主机权限或页面底部的总保存。 */
async function saveResumeDocument() {
  const resumeMd = $('resume-md').value;
  try {
    await chrome.storage.local.set({ resumeMd });
    loadedResumeMd = resumeMd;
    refreshOverview();
    return true;
  } catch (e) {
    $('save-status').className = 'status error';
    $('save-status').textContent = `简历保存失败：${e?.message || e}`;
    return false;
  }
}

$('resume-toggle').addEventListener('click', async () => {
  if (!resumeEditing) {
    setResumeMode(true);
    return;
  }
  const button = $('resume-toggle');
  button.disabled = true;
  button.textContent = '保存中…';
  const saved = await saveResumeDocument();
  button.disabled = false;
  if (!saved) {
    button.textContent = '完成';
    return;
  }
  setResumeMode(false);
  $('save-status').className = 'status success';
  $('save-status').textContent = '简历已保存并同步 ✓';
  setTimeout(() => { $('save-status').textContent = ''; }, 2500);
});

$('resume-md').addEventListener('keydown', e => {
  if (e.key !== 'Tab') return;
  e.preventDefault();
  const editor = $('resume-md');
  const edited = OB.applyTabEdit(editor.value, editor.selectionStart, editor.selectionEnd, e.shiftKey);
  editor.value = edited.value;
  editor.setSelectionRange(edited.selectionStart, edited.selectionEnd);
  editor.dispatchEvent(new Event('input', { bubbles: true }));
});

/* Markdown 预览区中拖选即复制；编辑区不绑定此行为，保留普通文本选择体验。 */
$('resume-view').addEventListener('mouseup', async () => {
  const selection = window.getSelection();
  const view = $('resume-view');
  if (!selection || selection.isCollapsed) return;
  if (!view.contains(selection.anchorNode) || !view.contains(selection.focusNode)) return;
  const text = selection.toString().trim();
  if (!text) return;
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    try { copied = document.execCommand('copy'); } catch { copied = false; }
  }
  $('save-status').className = copied ? 'status success' : 'status error';
  $('save-status').textContent = copied ? '已自动复制选中文字 ✓' : '自动复制失败';
  setTimeout(() => { $('save-status').textContent = ''; }, 2000);
});

/* ---------- 简历字数 ---------- */

function updateResumeCount() {
  const n = $('resume-md').value.length;
  $('resume-count').textContent = n ? `${n} 字` : '';
}
$('resume-md').addEventListener('input', updateResumeCount);

/* ---------- 上传简历文件并解析 ---------- */

let pendingResumeMd = null;

$('upload-resume').addEventListener('click', async () => {
  const result = await persistCurrentApiConfig();
  if (!result.ok) {
    setUploadStatus('error', result.message);
    return;
  }
  $('resume-file').click();
});

$('resume-file').addEventListener('change', async e => {
  const file = e.target.files && e.target.files[0];
  e.target.value = ''; // 允许重复选择同一文件
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) {
    setUploadStatus('error', '文件超过 10MB，请换小一点的文件');
    return;
  }
  hideImportBar();
  setUploadStatus('working', '提取文本中…');
  try {
    const rawText = await extractText(file);
    if (!rawText.trim()) throw new Error('未能从文件中提取到文本');
    setUploadStatus('working', 'AI 整理中…');
    const resp = await chrome.runtime.sendMessage({
      type: 'PARSE_RESUME',
      fileName: file.name,
      rawText: rawText.slice(0, 30000),
    });
    if (!resp?.ok) throw new Error(parseErrorText(resp));
    pendingResumeMd = resp.markdown;

    if (!$('resume-md').value.trim()) {
      // 简历区为空：直接导入
      applyImport('overwrite');
    } else {
      // 非空：由用户选择覆盖 / 追加 / 取消
      $('import-text').textContent = `解析完成（${pendingResumeMd.length} 字），当前已有简历：`;
      $('import-bar').hidden = false;
      setUploadStatus('', '');
    }
  } catch (err) {
    setUploadStatus('error', err?.message || String(err));
  }
});

function applyImport(mode) {
  if (pendingResumeMd == null) return;
  const ta = $('resume-md');
  if (mode === 'append' && ta.value.trim()) {
    ta.value = `${ta.value.trimEnd()}\n\n---\n\n${pendingResumeMd}`;
  } else {
    ta.value = pendingResumeMd;
  }
  pendingResumeMd = null;
  hideImportBar();
  updateResumeCount();
  refreshOverview();
  setUploadStatus('success', '已导入，确认无误后点「完成」即可保存');
}

$('import-overwrite').addEventListener('click', () => applyImport('overwrite'));
$('import-append').addEventListener('click', () => applyImport('append'));
$('import-cancel').addEventListener('click', () => {
  pendingResumeMd = null;
  hideImportBar();
  setUploadStatus('', '');
});

function hideImportBar() {
  $('import-bar').hidden = true;
}

function setUploadStatus(kind, text) {
  const el = $('upload-status');
  el.className = `status ${kind || ''}`.trim();
  el.textContent = text;
}

function parseErrorText(resp) {
  if (!resp) return '解析请求无响应';
  switch (resp.error) {
    case 'NO_API_KEY': return '请先配置 API Key';
    case 'EMPTY_FILE': return resp.detail || '未能从文件中提取到文本';
    case 'API_ERROR':
    case 'NETWORK':
    case 'TIMEOUT':
      return `调用大模型失败：${resp.detail || resp.error}`;
    default: return resp.detail || resp.error || '解析失败';
  }
}

/* 按格式提取纯文本：pdf.js / mammoth 在本地解析，文件不离开本机 */
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(label)), ms)),
  ]);
}

async function extractText(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (ext === 'md' || ext === 'txt') return file.text();
  if (ext === 'pdf') {
    const pdfjsLib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
    const data = await file.arrayBuffer();
    /* 先走独立 worker；卡住/失败则降级主线程（fake worker，worker 文件已作为普通脚本加载）。
       isEvalSupported:false 以遵守扩展页 CSP（禁 eval）。 */
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    let pdf;
    try {
      pdf = await withTimeout(pdfjsLib.getDocument({ data, isEvalSupported: false }).promise, 8000, 'PDF 打开超时');
    } catch {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/__force_fake_worker__';
      pdf = await withTimeout(pdfjsLib.getDocument({ data, isEvalSupported: false }).promise, 8000, 'PDF 打开超时');
    }
    const parts = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      parts.push(tc.items.map(it => it.str).join(' '));
    }
    return parts.join('\n');
  }
  if (ext === 'docx') {
    const res = await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return res.value || '';
  }
  throw new Error('仅支持 PDF / DOCX / MD / TXT 文件');
}

/* ---------- 运行日志查看器 ----------
   读取 shared/logger.js 持久化到 chrome.storage.local.obLogs 的条目，
   最新在前；按级别着色（error 红 / warn 黄 / debug 灰 / info 默认）。 */

const OBLog = globalThis.OBLog;

async function renderLogs() {
  const obj = await chrome.storage.local.get(OBLog.STORAGE_KEY);
  const logs = Array.isArray(obj[OBLog.STORAGE_KEY]) ? obj[OBLog.STORAGE_KEY] : [];
  const list = $('logs-list');
  if (!logs.length) {
    const empty = document.createElement('div');
    empty.className = 'log-row log-debug';
    empty.textContent = '暂无日志';
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(...logs.slice().reverse().map(e => {
    const row = document.createElement('div');
    row.className = `log-row log-${e.level || 'info'}`;
    row.textContent = OBLog.format(e);
    return row;
  }));
}

$('logs-refresh').addEventListener('click', renderLogs);

$('logs-copy').addEventListener('click', async () => {
  const obj = await chrome.storage.local.get(OBLog.STORAGE_KEY);
  const logs = Array.isArray(obj[OBLog.STORAGE_KEY]) ? obj[OBLog.STORAGE_KEY] : [];
  if (!logs.length) return;
  try {
    await navigator.clipboard.writeText(logs.map(e => OBLog.format(e)).join('\n'));
    $('logs-copy').textContent = '已复制 ✓';
    setTimeout(() => { $('logs-copy').textContent = '复制'; }, 1500);
  } catch { /* 剪贴板不可用时静默 */ }
});

$('logs-clear').addEventListener('click', async () => {
  await chrome.storage.local.remove(OBLog.STORAGE_KEY);
  renderLogs();
});

load();
renderLogs();
