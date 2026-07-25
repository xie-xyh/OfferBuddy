# Privacy Policy / 隐私政策 — OfferBuddy

Last updated / 更新日期：2026-07-25

## 中文

OfferBuddy（AI 简历自动填写）是一款浏览器扩展，帮助用户按自己的简历自动填写招聘网页表单。我们按以下原则处理你的数据：

### 存储在本机的数据

以下数据仅保存在浏览器 `chrome.storage.local`（你的设备上），不会同步到我们的任何服务器——我们没有任何服务器：

- 各模型厂商的 API Key（按厂商分开存储）
- 简历 Markdown、补充资料、附加填写指令
- 界面偏好（悬浮按钮开关与位置）

### 会离开本机的数据

仅在你主动使用对应功能时，以下内容会发送给**你自己配置的模型接口**（如 DeepSeek 或你填写的其他 OpenAI 兼容地址）：

- 解析简历时：上传简历文件提取出的文本（PDF/DOCX 的文本提取在本机完成）
- 自动填写时：简历、补充资料、附加指令、当前页面的表单字段描述（标签、类型、选项等）
- 使用助手对话时：对话内容与上述简历相关资料

数据接收方是你选择的模型服务商，其数据处理适用该服务商的隐私政策。扩展不会将数据发送到任何其他第三方。

### 我们不做什么

- 不收集遥测、不做行为分析、不展示广告
- 不出售、出租任何用户数据，不与第三方共享（除上述你自选的模型接口）
- 不替你点击提交、不处理验证码、不绕过登录

### 权限用途

- `storage`：保存上述本机配置
- `activeTab` + `scripting`：你点击「自动填写本页」时，向当前页面注入字段识别与回填脚本
- `content_scripts`（http/https 页面）：显示悬浮简历/助手面板
- 主机权限 `https://api.deepseek.com/*`：默认模型接口；可选全主机权限：你在设置页配置自定义接口地址时，按需单独请求对应 origin

### 数据保留与删除

所有数据都在本机。卸载扩展即全部删除；你也可以随时在设置页清除简历与 Key。

### 联系

如有隐私问题，请在 GitHub 仓库提 Issue：<https://github.com/xie-xyh/OfferBuddy/issues>

---

## English

OfferBuddy is a browser extension that fills job application forms based on your own resume. We run no servers of our own.

**Stored locally only** (in `chrome.storage.local` on your device): API keys per model provider, your resume Markdown, supplementary notes, custom fill instructions, and UI preferences.

**Sent off-device**: only when you actively use a feature, the following is sent to the model API endpoint *you configured yourself* (e.g. DeepSeek or any OpenAI-compatible base URL you provide): extracted resume text (PDF/DOCX text extraction happens locally), your resume/notes/instructions together with the current page's form field descriptors, and chat messages with the assistant. Nothing is sent anywhere else.

**We do not**: collect telemetry, track behavior, show ads, sell or share user data with third parties (other than the model provider you chose), click submit, solve CAPTCHAs, or bypass logins.

**Permissions**: `storage` (local settings), `activeTab` + `scripting` (inject the fill script into the current tab when you click "fill this page"), `content_scripts` (floating resume/assistant panel on http/https pages), host permission for the default API endpoint, and optional broad host access requested per-origin only when you configure a custom API address.

**Retention**: everything stays on your device and is deleted on uninstall; you can clear resume and keys anytime in the settings page.

**Contact**: <https://github.com/xie-xyh/OfferBuddy/issues>
