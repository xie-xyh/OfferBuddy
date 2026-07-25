# 自动发布到 Chrome Web Store — 一次性配置指南

目标：`git tag v<x.y.z> && git push --tags` 即可自动 打包 → 测试 → 上传 → 提交审核。
工作流在 `.github/workflows/publish.yml`，以下步骤只需配置一次。

## 前提

- 已在商店后台**手动上传过一次**扩展（拿到扩展 ID）。首次上传走 `scripts/pack.sh` + 后台手动传。
- 扩展 ID 在 Developer Dashboard 的条目页可见（32 位字母），也出现在条目 URL 末尾。

## 1. 开通 Chrome Web Store API

1. 打开 [Google Cloud Console](https://console.cloud.google.com/)，新建一个项目（或用现有项目）。
2. 「API 和服务」→「启用 API 和服务」→ 搜索 **Chrome Web Store API** → 启用。

## 2. 配置 OAuth

1. 「API 和服务」→「OAuth 同意屏幕」：选 **外部（External）**，填应用名和邮箱即可。
2. **重要**：把发布状态改为 **In production（正式版）**。停留在 Testing 状态时，refresh token **7 天就过期**，自动化会定期失效。
3. 「凭据」→「创建凭据」→「OAuth 客户端 ID」→ 应用类型选 **桌面应用（Desktop app）**，记下 Client ID 和 Client Secret。

## 3. 获取 refresh token

1. 打开 [OAuth 2.0 Playground](https://developers.google.com/oauthplayground)。
2. 右上角齿轮 ⚙ → 勾选「Use your own OAuth credentials」，填入上一步的 Client ID / Secret。
3. 左侧「Select & authorize APIs」输入框粘贴 scope：
   `https://www.googleapis.com/auth/chromewebstore`
   点「Authorize APIs」，用开通了 Chrome Web 开发者的那个 Google 账号授权。
4. 回到 Step 2 点「Exchange authorization code for tokens」，复制 **Refresh token**。

## 4. 配置仓库 Secrets

仓库 → Settings → Secrets and variables → Actions → New repository secret，共 4 个：

| Secret | 值 |
| --- | --- |
| `CHROME_CLIENT_ID` | 第 2 步的 Client ID |
| `CHROME_CLIENT_SECRET` | 第 2 步的 Client Secret |
| `CHROME_REFRESH_TOKEN` | 第 3 步的 Refresh token |
| `CHROME_EXTENSION_ID` | 商店后台的扩展 ID |

## 5. 日常使用

```bash
# manifest.json 版本号 bump（feat→minor / fix→patch，仓库已有约定）并提交后：
git tag v0.10.2
git push && git push --tags
```

工作流会校验 tag 与 manifest 版本一致，跑 `npm test`，打包并上传，最后提交审核。
发布仍是**提交审核**而不是立即上线，审核时长与手动发布相同（通常数天到两周）。

## 说明

- 每次上传商店都要求版本号严格递增，tag 流程天然满足这一点。
- 不想自动时可以只在 Actions 页手动 **Run workflow**（`workflow_dispatch`）。
- Secrets 只存在 GitHub 加密仓库里，工作流脚本不含任何明文。
