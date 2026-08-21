/* OfferBuddy — Service Worker
   职责：读取本地配置与简历 → 构造 prompt → 调用大模型 API（OpenAI 兼容）。
   消息请求：
   - PREPARE_AGENT（本地整理并缓存 Markdown 简历）
   - AGENT_PLAN（按当前页面观察规划一轮动作）
   - AGENT_CANCEL（按 runId 中止正在进行的模型请求）
   - GENERATE_FILL（生成字段填写值）
   - PLAN_ENTRIES（规划「添加条目」点击次数）
   - PARSE_RESUME（把上传简历的原始文本整理为 Markdown）
   长连接：
   - CHAT_STREAM（Port：页面助手流式对话，SSE 增量推送给页面渲染）
   另：安装/启动时向已打开的页面补注入悬浮简历按钮
   （manifest content_scripts 只覆盖之后加载的页面，这里补存量页面，免去手动刷新）。
   API Key 按厂商分存于 chrome.storage.local，由用户在设置页自行填写。
   纯逻辑（JSON 解析 / 旧模型映射 / prompt 拼装 / SSE 解析等）在 shared/core.js。 */

importScripts('shared/core.js', 'shared/agent.js', 'shared/logger.js');
const OB = globalThis.OB;
const OBAgent = globalThis.OBAgent;
const log = globalThis.OBLog.createLogger('background');

const DEFAULT_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_MODEL = 'deepseek-v4-flash';
const REQUEST_TIMEOUT_MS = 120000; // 长简历解析可能超过 60s
const KEEPALIVE_INTERVAL_MS = 20000; // MV3 Service Worker 30s 无活动会被终止
const activeAgentControllers = new Map(); // runId → Set<AbortController>
const cancelledAgentRequests = new Set();

const SYSTEM_PROMPT = `你是招聘网页表单自动填写助手。用户会给你：
1) 简历（Markdown 格式）
2) 可选的补充资料（用户确认过的简历外成稿，如自我介绍、游戏经历，与简历同为填写依据）
3) 可选的附加填写指令
4) 网页表单字段列表（JSON 数组，每项含 index/tag/type/name/id/label/group/entry/placeholder/required；select 与 fakeselect 含 options；radio/checkbox 含 checked）。
   - group：字段所在板块/分组的标题（如“项目经验”“教育经历”）。复合字段（如“起止时间”的年/月多个下拉）共享同一个 group 或 label，请按语义分别填：年填 4 位年份、月填 1-12 的月份。
   - entry：同一 group 下的第几段经历（如教育经历有两段，entry=1 为第 1 段、entry=2 为第 2 段）。请把简历中该类经历按先后顺序与 entry 一一对应。
   - type=richtext：富文本框，按纯文本填写。type=fakeselect：自定义下拉，必须从 options 中选一项原文返回。

请判断每个字段应填的内容，返回一个纯 JSON 对象：{ "字段index（字符串）": "要填写的值（字符串）" }。

规则：
1. 只输出 JSON，不要任何解释或 markdown 代码块。
2. 只为有把握的字段返回值；简历与补充资料中都没有依据的信息不要返回该字段，留给用户手填。严禁编造公司、学校、经历、证件号等事实。
3. select 下拉框：从 options 中挑最合适的一项，【原样返回该项文本】（含数字、空格、单位），不要只回数字或自造文本。
4. radio：只对你认为应被选中的那一项返回 "true"，其余不返回。checkbox：需要勾选返回 "true"，需要取消返回 "false"，不确定则不返回。
5. type=date 返回 "YYYY-MM-DD"；type=month 返回 "YYYY-MM"；type=number 只返回数字（如年龄、工作年限）。
6. 长文本经历类字段（项目描述、工作内容、工作总结、教育经历描述、实习/实践经历、自我评价等）：【逐字复制简历中对应段落的原文】，一个标点都不得改动，禁止概括、润色、扩写、改写，保留原文的换行与列表符号。同一 group 下有多组重复字段时，按简历中经历的先后顺序一一对应填写。仅当字段有明确字数上限时，截取原文开头至限额。补充资料中有对应成稿（如自我介绍、游戏经历）时，同样逐字采用原文。
7. 其他开放文本（如一句话求职意向）：基于简历事实撰写，语言与简历一致。
8. 附加指令优先级最高（例如“期望薪资填面议”）。`;

const AGENT_PROMPT = `你是求职表单填写助手，用户正在填写招聘网页表单，会基于自己的简历与你对话。你可以：
1) 基于用户的简历与补充资料，回答求职相关问题、润色经历表述；
2) 代写简历中没有的内容（自我介绍、游戏经历、开放性问答等）：语言风格与简历一致，不与简历中的事实冲突；纯属创作、简历中毫无依据的内容，在回答末尾单独一行标注「（以上为代写创作，请确认后使用）」。

规则：
1. 直接给出可用的成稿，不要客套话、不要解释过程。
2. 简历中的事实（公司、学校、时间、数字）不得编造或篡改。
3. 用户给出字段要求（字数、格式、语言）时严格遵循；没给字数时成稿控制在 200 字以内。`;

const PLAN_PROMPT = `你是表单结构分析助手。招聘网页通常允许重复添加同类条目（如多段教育经历、工作经历、项目经历）。
用户会给你：
1) 已结构化的候选人资料（JSON）
2) 页面上检测到的「添加条目」按钮列表（每项含 section 编号、按钮文本 buttonText、所在板块标题 sectionTitle、该区域当前已有的字段标签 currentFields）

请根据简历判断：每个按钮【还需要点击几次】，页面上的条目数才能覆盖简历中的同类经历。
- 返回纯 JSON：{ "addClicks": { "s0": 1 } }，只输出需要点击的按钮，其余不输出。
- 按 sectionTitle 与 currentFields 判断该按钮对应简历中的哪类经历（教育/工作/项目/实习等）。
- currentFields 若已按组重复出现（同一套字段出现多遍），说明页面已有多组，按实际组数计算还差几组。
- 例如简历有两段项目经历，而页面当前只有一组项目字段，则该按钮点击 1 次。
- 每个按钮最多 4 次；没有把握就给 0 或不输出。只输出 JSON。`;

const RESUME_PARSE_PROMPT = `你是简历解析助手。用户会给你从简历文件中提取的原始文本（可能来自 PDF/Word，换行与排版可能混乱）。
请把它整理成结构清晰的 Markdown 简历，要求：
1. 用 Markdown 标题与列表组织：基本信息（姓名/电话/邮箱/城市等）、教育经历、工作/实习经历、项目经历、技能、证书/语言/自我评价等，按原文实际内容取舍板块。
2. 【逐字保留原文表述】，不得润色、概括、扩写或改写；仅修正明显的文本提取错误（如断开的单词、多余空格、乱码）。
3. 原文没有的信息不要编造，直接省略对应板块。
4. 只输出 Markdown 本身，不要任何解释或代码块标记。`;

const AGENT_PLAN_PROMPT = `你是招聘表单自动填写 Agent 的规划器。输入包含已结构化的候选人资料，以及浏览器刚刚观察到的当前可交互字段。
返回纯 JSON：{"actions":[{"index":0,"value":"...","confidence":0.95,"reason":"资料中的对应事实"}]}。
规则：
1. 只能为输入 observations 中的 index 规划动作；优先 required=true 且 empty=true 的字段。
2. 只填写能够由候选人资料或附加指令可靠推出的内容；证件号、政治面貌等无依据字段必须跳过，严禁编造。
3. group + entry 表示某类经历的第几条，必须与资料数组按顺序对应；part 表示复合日期的开始/结束/年/月。
4. options 非空时，value 必须逐字返回其中一项。options 为空的 fakeselect 可以先返回资料中的目标值，浏览器打开下拉后会匹配并在失败时重新观察真实选项。
5. 长文本直接使用资料中保存的原文，不得改写；日期按控件语义输出。
6. actions 按页面依赖顺序排列：省/市、学校/专业等联动字段先填写上游字段；radio/checkbox 只在确实要选中时返回 value="true"。
7. 不得规划提交表单，也不得替用户勾选隐私协议、信息收集授权、真实性承诺等法律同意项，这些必须由用户本人确认。
8. current 非空且用户没有要求覆盖时通常不要行动。reason 只写简短依据，不要复制候选人的隐私内容。`;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = msg?.type === 'GENERATE_FILL' ? generateFill
    : msg?.type === 'PREPARE_AGENT' ? prepareAgent
    : msg?.type === 'AGENT_PLAN' ? planAgentActions
    : msg?.type === 'AGENT_CANCEL' ? cancelAgentRequest
    : msg?.type === 'PLAN_ENTRIES' ? planEntries
    : msg?.type === 'PARSE_RESUME' ? parseResume
    : null;
  if (!handler) return undefined;
  handler(msg)
    .then(sendResponse)
    .catch(err => sendResponse({ ok: false, error: 'REQUEST_FAILED', detail: String(err?.message || err) }));
  return true; // 异步响应
});

/* 页面助手流式对话：sendMessage 只有一次性响应，流式需用长连接 Port。
   页面连上后首条消息为请求体 { messages, page }，随后陆续收到
   { type:'delta', text } / { type:'done' } / { type:'error', error, detail }。 */
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'CHAT_STREAM') return;
  const controller = new AbortController();
  port.onDisconnect.addListener(() => controller.abort()); // 页面关闭/导航走 → 中止流
  port.onMessage.addListener(msg => {
    streamChatAssist(port, msg, controller)
      .catch(err => postToPort(port, { type: 'error', error: 'REQUEST_FAILED', detail: String(err?.message || err) }));
  });
});

function postToPort(port, obj) {
  try { port.postMessage(obj); } catch { /* 页面已断开 */ }
}

async function streamChatAssist(port, msg, controller) {
  const { cfg, error } = await loadConfig();
  if (error) {
    log.error('页面助手配置错误', { error: error.error });
    postToPort(port, { type: 'error', error: error.error, detail: error.detail });
    return;
  }

  const t0 = Date.now();
  log.info('页面助手对话开始', { model: cfg.model, history: (msg.messages || []).length, resumeLen: (cfg.resumeMd || '').length });

  const userMessage = OB.buildChatUserMessage({
    title: msg.page?.title,
    url: msg.page?.url,
    resumeMd: cfg.resumeMd,
    profileNotes: cfg.profileNotes,
    extraInstructions: cfg.extraInstructions,
    history: msg.messages,
  });

  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  // 流式读取期间每 20s ping 一次，防止 Service Worker 被 Chrome 终止（30s 空闲限制）
  const keepAlive = setInterval(() => { chrome.runtime.getPlatformInfo(() => {}); }, KEEPALIVE_INTERVAL_MS);
  let res;
  try {
    res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0,
        stream: true,
        messages: [
          { role: 'system', content: AGENT_PROMPT },
          { role: 'user', content: userMessage },
        ],
      }),
    });
  } catch (e) {
    clearTimeout(timer);
    clearInterval(keepAlive);
    log.warn('页面助手请求失败', { ms: Date.now() - t0, error: e?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' });
    if (e?.name === 'AbortError') postToPort(port, { type: 'error', error: 'TIMEOUT', detail: '请求超时（120s）' });
    else postToPort(port, { type: 'error', error: 'NETWORK', detail: String(e?.message || e) });
    return;
  }

  if (!res.ok || !res.body) {
    const text = (await res.text().catch(() => '')).slice(0, 300);
    clearTimeout(timer);
    clearInterval(keepAlive);
    log.warn(`页面助手 HTTP ${res.status}`, { ms: Date.now() - t0, detail: text.slice(0, 200) });
    postToPort(port, { type: 'error', error: 'API_ERROR', detail: `HTTP ${res.status}: ${text}` });
    return;
  }

  /* 某些「OpenAI 兼容」网关会忽略 stream:true 直接返回整段 JSON：
     降级为解析后单次推送，避免零增量被误判为「未返回内容」 */
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream')) {
    const raw = await res.text().catch(() => '');
    clearTimeout(timer);
    clearInterval(keepAlive);
    const obj = OB.parseJsonObject(raw);
    const content = obj?.choices?.[0]?.message?.content || '';
    if (content) {
      postToPort(port, { type: 'delta', text: content });
      postToPort(port, { type: 'done' });
      log.info('页面助手对话完成（非流式降级）', { ms: Date.now() - t0, textLen: content.length });
    } else {
      log.warn('页面助手非流式响应无法解析', { ms: Date.now() - t0 });
      postToPort(port, { type: 'error', error: 'API_ERROR', detail: `非流式响应且无法解析：${raw.slice(0, 200)}` });
    }
    return;
  }

  /* 逐行读 SSE：data: {...} → 提取 delta.content 推给页面；[DONE] 收尾 */
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawDone = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        const parsed = OB.parseSseDataLine(line);
        if (!parsed) continue;
        if (parsed.done) { sawDone = true; break; }
        if (parsed.delta) postToPort(port, { type: 'delta', text: parsed.delta });
      }
      if (sawDone) break;
    }
    postToPort(port, { type: 'done' });
    log.info('页面助手对话完成', { ms: Date.now() - t0 });
  } catch (e) {
    log.warn('页面助手流式读取中断', { ms: Date.now() - t0, error: e?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' });
    if (e?.name === 'AbortError') postToPort(port, { type: 'error', error: 'TIMEOUT', detail: '请求超时（120s）' });
    else postToPort(port, { type: 'error', error: 'NETWORK', detail: String(e?.message || e) });
  } finally {
    clearTimeout(timer);
    clearInterval(keepAlive);
    reader.cancel().catch(() => {});
  }
}

/* 向所有已打开页面补注入悬浮简历按钮；chrome:// 等不可注入页面逐个忽略。
   resume-fab.js 自带防重入（__offerBuddyFabLoaded），重复注入无副作用。 */
const FAB_FILES = ['shared/core.js', 'vendor/marked.umd.js', 'vendor/purify.min.js', 'resume-fab.js'];
async function injectFabIntoOpenTabs() {
  let tabs;
  try { tabs = await chrome.tabs.query({}); } catch { return; }
  for (const tab of tabs || []) {
    if (!tab.id) continue;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: FAB_FILES });
    } catch { /* 不可注入的页面，跳过 */ }
  }
}
chrome.runtime.onInstalled.addListener(() => { injectFabIntoOpenTabs(); });
chrome.runtime.onStartup.addListener(() => { injectFabIntoOpenTabs(); });

async function loadConfig({ requireResume = true } = {}) {
  const raw = await chrome.storage.local.get(['provider', 'apiKeys', 'apiKey', 'baseUrl', 'model', 'resumeMd', 'extraInstructions', 'profileNotes']);
  const provider = raw.provider || 'deepseek';
  // 按厂商取 Key；raw.apiKey 为旧版单 Key 配置的兼容兜底
  const apiKey = (raw.apiKeys && raw.apiKeys[provider]) || raw.apiKey || '';
  if (!apiKey) return { error: { ok: false, error: 'NO_API_KEY' } };
  if (requireResume && (!raw.resumeMd || !raw.resumeMd.trim())) {
    return { error: { ok: false, error: 'NO_RESUME' } };
  }
  return {
    cfg: {
      apiKey,
      baseUrl: (raw.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, ''),
      model: OB.resolveModel(raw.model) || DEFAULT_MODEL,
      resumeMd: raw.resumeMd,
      extraInstructions: raw.extraInstructions,
      profileNotes: raw.profileNotes,
    },
  };
}

/* 调 chat/completions，统一错误格式；jsonMode=true 时按 JSON 对象解析返回。
   label 用于日志区分业务（填写生成/条目规划/简历解析/页面助手）；
   日志只记模型名/长度/耗时/错误码，不记 Key 与简历正文。 */
function registerAgentController(requestId, controller) {
  if (!requestId) return;
  const controllers = activeAgentControllers.get(requestId) || new Set();
  controllers.add(controller);
  activeAgentControllers.set(requestId, controllers);
}

function unregisterAgentController(requestId, controller) {
  if (!requestId) return;
  const controllers = activeAgentControllers.get(requestId);
  if (!controllers) return;
  controllers.delete(controller);
  if (!controllers.size) activeAgentControllers.delete(requestId);
}

async function cancelAgentRequest(msg) {
  const requestId = String(msg.runId || '');
  if (!requestId) return { ok: false, error: 'NO_RUN_ID' };
  cancelledAgentRequests.add(requestId);
  const controllers = activeAgentControllers.get(requestId);
  let canceled = 0;
  for (const controller of controllers || []) {
    if (!controller.signal.aborted) {
      controller.abort('AGENT_CANCELLED');
      canceled++;
    }
  }
  activeAgentControllers.delete(requestId);
  setTimeout(() => cancelledAgentRequests.delete(requestId), 300000);
  log.info('Agent 请求中断', { requestId, canceled });
  return { ok: true, canceled };
}

async function callChat(cfg, systemPrompt, userMessage, { jsonMode = true, label = 'chat', requestId = '' } = {}) {
  if (requestId && cancelledAgentRequests.has(requestId)) return { ok: false, error: 'CANCELLED' };
  const t0 = Date.now();
  log.debug(`${label} 请求开始`, { model: cfg.model, msgLen: userMessage.length, resumeLen: (cfg.resumeMd || '').length });
  const controller = new AbortController();
  registerAgentController(requestId, controller);
  const timer = setTimeout(() => controller.abort('TIMEOUT'), REQUEST_TIMEOUT_MS);
  // 长请求期间每 20s ping 一次，防止 Service Worker 被 Chrome 终止（30s 空闲限制）
  const keepAlive = setInterval(() => { chrome.runtime.getPlatformInfo(() => {}); }, KEEPALIVE_INTERVAL_MS);
  let res;
  try {
    res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
      }),
    });
  } catch (e) {
    if (controller.signal.aborted || e?.name === 'AbortError') {
      if (controller.signal.reason === 'AGENT_CANCELLED' || cancelledAgentRequests.has(requestId)) {
        log.info(`${label} 已中断`, { ms: Date.now() - t0 });
        return { ok: false, error: 'CANCELLED' };
      }
      log.warn(`${label} 请求超时`, { ms: Date.now() - t0 });
      return { ok: false, error: 'TIMEOUT', detail: '请求超时（120s）' };
    }
    log.warn(`${label} 网络错误`, { ms: Date.now() - t0, detail: String(e?.message || e).slice(0, 200) });
    return { ok: false, error: 'NETWORK', detail: String(e?.message || e) };
  } finally {
    clearTimeout(timer);
    clearInterval(keepAlive);
    unregisterAgentController(requestId, controller);
  }

  if (!res.ok) {
    const text = (await res.text().catch(() => '')).slice(0, 300);
    log.warn(`${label} HTTP ${res.status}`, { ms: Date.now() - t0, detail: text.slice(0, 200) });
    return { ok: false, error: 'API_ERROR', detail: `HTTP ${res.status}: ${text}` };
  }

  const data = await res.json();
  const content = (data?.choices?.[0]?.message?.content || '').trim();
  if (!jsonMode) {
    log.debug(`${label} 请求结束`, { ms: Date.now() - t0, textLen: content.length });
    return { ok: true, text: content };
  }
  const obj = OB.parseJsonObject(content);
  if (!obj) {
    log.warn(`${label} 返回 JSON 解析失败`, { ms: Date.now() - t0, contentLen: content.length });
    return { ok: false, error: 'BAD_JSON', detail: content.slice(0, 300) };
  }
  log.debug(`${label} 请求结束`, { ms: Date.now() - t0, keys: Object.keys(obj).length });
  return { ok: true, data: obj };
}

/* 瞬时错误（网络/超时/5xx/JSON 解析失败）自动重试，最多 3 次 */
async function callChatWithRetry(cfg, systemPrompt, userMessage, opts) {
  const label = opts?.label || 'chat';
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      log.info(`${label} 重试第 ${attempt} 次`, {
        reason: last ? `${last.error}${last.detail ? `：${String(last.detail).slice(0, 120)}` : ''}` : '未知',
      });
      await new Promise(r => setTimeout(r, 1000 * attempt));
    }
    const r = await callChat(cfg, systemPrompt, userMessage, opts);
    if (r.ok) return r;
    if (r.error === 'CANCELLED') {
      if (opts?.requestId) cancelledAgentRequests.delete(opts.requestId);
      return r;
    }
    last = r;
    const retryable = ['NETWORK', 'TIMEOUT', 'BAD_JSON'].includes(r.error)
      || (r.error === 'API_ERROR' && /HTTP 5\d\d/.test(r.detail || ''));
    if (!retryable) return r;
  }
  return last;
}

async function generateFill(msg) {
  const { cfg, error } = await loadConfig();
  if (error) return error;

  const fieldCount = (msg.fields || []).length;
  const t0 = Date.now();
  log.info('生成填写值开始', { fields: fieldCount, model: cfg.model, resumeLen: (cfg.resumeMd || '').length });

  const userMessage = OB.buildFillUserMessage({
    title: msg.title,
    url: msg.url,
    resumeMd: cfg.resumeMd,
    extraInstructions: cfg.extraInstructions,
    profileNotes: cfg.profileNotes,
    fieldsJson: JSON.stringify(msg.fields, null, 2),
  });

  const r = await callChatWithRetry(cfg, SYSTEM_PROMPT, userMessage, { label: '填写生成' });
  if (!r.ok) {
    log.error('生成填写值失败', { error: r.error, detail: String(r.detail || '').slice(0, 200) });
    return r;
  }
  log.info('生成填写值完成', { ms: Date.now() - t0, fields: fieldCount, values: Object.keys(r.data).length });
  return { ok: true, values: r.data };
}

async function ensureResumeProfile(cfg) {
  const resumeProfileHash = OBAgent.fingerprint(`local-profile-v2\n${cfg.resumeMd || ''}\n${cfg.profileNotes || ''}`);
  const cached = await chrome.storage.local.get(['resumeProfileHash', 'resumeProfile']);
  if (cached.resumeProfileHash === resumeProfileHash && cached.resumeProfile && typeof cached.resumeProfile === 'object') {
    return { ok: true, profile: cached.resumeProfile, cached: true, resumeProfileHash };
  }

  const profile = OBAgent.buildLocalResumeProfile(cfg.resumeMd, cfg.profileNotes);
  await chrome.storage.local.set({ resumeProfileHash, resumeProfile: profile });
  return { ok: true, profile, cached: false, resumeProfileHash };
}

async function prepareAgent() {
  const { cfg, error } = await loadConfig();
  if (error) return error;
  const r = await ensureResumeProfile(cfg);
  if (r.ok) log.info('Agent 本地简历就绪', { cached: r.cached, profileHash: r.resumeProfileHash });
  return r.ok ? { ok: true, cached: r.cached } : r;
}

async function planAgentActions(msg) {
  const { cfg, error } = await loadConfig();
  if (error) return error;
  const prepared = await ensureResumeProfile(cfg);
  if (!prepared.ok) return prepared;
  const observations = OBAgent.compactObservations(msg.observations || []);
  const userMessage = [
    `【页面】${msg.title || ''}`,
    `【地址】${msg.url || ''}`,
    `【观察轮次】${Number(msg.round || 1)}`,
    '', '【候选人结构化资料 JSON】', JSON.stringify(prepared.profile),
    '', '【当前页面 observations JSON】', JSON.stringify(observations),
    '', '【附加填写指令】', cfg.extraInstructions || '（无）',
  ].join('\n');
  const r = await callChatWithRetry(cfg, AGENT_PLAN_PROMPT, userMessage, {
    label: `Agent 第 ${Number(msg.round || 1)} 轮规划`,
    requestId: msg.runId,
  });
  if (!r.ok) return r;
  return { ok: true, actions: Array.isArray(r.data.actions) ? r.data.actions : [] };
}

async function planEntries(msg) {
  const { cfg, error } = await loadConfig();
  if (error) return error;

  const t0 = Date.now();
  log.info('条目规划开始', { sections: (msg.sections || []).length, model: cfg.model });

  const prepared = await ensureResumeProfile(cfg);
  if (!prepared.ok) return prepared;
  const userMessage = [
    '【候选人结构化资料 JSON】',
    JSON.stringify(prepared.profile),
    '',
    '【页面上的「添加条目」按钮 JSON】',
    JSON.stringify(msg.sections, null, 2),
    '',
    '请返回 JSON：{ "addClicks": { "s0": 点击次数 } }',
  ].join('\n');

  const r = await callChatWithRetry(cfg, PLAN_PROMPT, userMessage, { label: '条目规划', requestId: msg.runId });
  if (!r.ok) {
    log.error('条目规划失败', { error: r.error, detail: String(r.detail || '').slice(0, 200) });
    return r;
  }
  log.info('条目规划完成', { ms: Date.now() - t0, addClicks: r.data.addClicks || {} });
  return { ok: true, addClicks: r.data.addClicks || {} };
}

async function parseResume(msg) {
  const { cfg, error } = await loadConfig({ requireResume: false });
  if (error) return error;

  const rawText = String(msg.rawText || '').slice(0, 30000).trim();
  if (!rawText) return { ok: false, error: 'EMPTY_FILE', detail: '未能从文件中提取到文本' };

  const t0 = Date.now();
  log.info('简历解析开始', { rawLen: rawText.length, model: cfg.model });

  const userMessage = [
    `【文件名】${msg.fileName || '简历'}`,
    '',
    '【提取出的原始文本】',
    rawText,
    '',
    '请整理为 Markdown 简历。',
  ].join('\n');

  const r = await callChatWithRetry(cfg, RESUME_PARSE_PROMPT, userMessage, { jsonMode: false, label: '简历解析' });
  if (!r.ok) {
    log.error('简历解析失败', { error: r.error, detail: String(r.detail || '').slice(0, 200) });
    return r;
  }
  if (!r.text) return { ok: false, error: 'EMPTY_RESULT', detail: '大模型未返回内容' };
  log.info('简历解析完成', { ms: Date.now() - t0, mdLen: r.text.length });
  return { ok: true, markdown: r.text };
}
