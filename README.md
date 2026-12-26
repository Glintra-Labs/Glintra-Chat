[README.md](https://github.com/user-attachments/files/36860329/README.md)
# Glintra-Chat

[English](#glintra-chat) | [简体中文](#简体中文)

Glintra-Chat is an Android chat app built on top of the open-source [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) (MIT) frontend: a WebView shell wraps the customized frontend into an installable APK, without changing the "pure frontend + no backend, data in IndexedDB" design.

## Based on

- **Upstream**: [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) (MIT) — the complete chat UI, streaming replies, deep thinking, search, attachments, voice input/read-aloud, themes, i18n, history import/export.
- **Reference**: [S-Neur/deepseek-api-app](https://github.com/S-Neur/deepseek-api-app) (MIT) — Android WebView shell approach.
- **Organization**: upstream source stays in the repo root (minimal changes for easy rebasing); everything new lives in `android/` (WebView shell, Manifest, resources, packaging script) and `BUILD.md` (environment, build, signing, install).

## Added in Glintra-Chat

### Android delivery
- `app` = custom WebView shell + frontend assets, packaged by **aapt2 + javac + d8 + zipalign + apksigner** (no Gradle), self-signed with **v2** signature; Android 10+ (minSdk 29 / targetSdk 35), phone + tablet.
- Permissions limited to `INTERNET` / `RECORD_AUDIO` / `MODIFY_AUDIO_SETTINGS`; no storage permission — import/export goes through SAF / MediaStore.
- Frontend assets are served from a fixed custom https origin (`https://appassets.androidplatform.net`), stable origin so IndexedDB data survives updates.
- Export goes through a JS bridge → MediaStore "Downloads"; photo / gallery / file upload through SAF with files copied to app cache; camera launches the system camera (no `CAMERA` permission).

### Tablet / large-screen adaptation
- Two-column layout at ≥840dp (persistent session list + chat area), drawer single-column on phones; message column capped at 860px centered; Portrait/landscape/split-screen/DeX.
- Touch-first: hover-only interactions have click entries; ≥48dp tap targets; soft keyboard insets; physical keyboard Enter / Shift+Enter; system font scaling 130% / 150%; no fixed `100vh` (dvh / viewport height).

### Import / export (multi-format)
- **Chatbox Markdown** (`.md`) import: speaker whitelist, `---` handling, image placeholders into attachments, header metadata, real empty AI replies preserved to match the "共 N 条" count.
- **SimpleChat / Orbit Chat** archive (`.zip`): detects `format=simplechat-archive`, parses `markdown/*.md` (one conversation per file), skips the huge `backup.json`.
- **Generic JSON** (`.json`): `messages` array with `role`/`content`/attachments, line numbers in syntax errors.
- **Replacement / Merge** modes with `sha256(title + first message)` dedupe; atomic staging commit, rollback on failure; progress + statistics (sessions / messages / skipped).
- **Handoff package** (交接包): pick any conversation in Settings → choose content range (last 10/20/50 rounds or all) → optional persona prompt → generate and **send directly into a new chat** (enforces a safe send limit to avoid OOM on long conversations).

### Models & API
- Model switch (`deepseek-flash` / `deepseek-v4-pro`), persisted.
- **Thinking effort** (DeepSeek only): low / high / max (`reasoning.effort`), sent only with DeepSeek source and thinking enabled.
- **Custom API source** (OpenAI-compatible, e.g. GLM / Qwen): Base URL + model name; speech features remain on DeepSeek.
- **Account balance**: Settings → Data shows `/user/balance` (total, topped-up, granted) with refresh.

### Session list
- Rename / **Pin** (pinned group + pin icon, persisted) / **Multi-select** (batch delete) / Delete — aligned with the official DeepSeek app menu (no "Share").
- Progressive sidebar rendering for large session counts (80 per batch + scroll load).
- CSS import/export animation, list ordering by pin time then update time.

### Interaction & polish
- Voice input: click mic → voice mode → **hold to talk, release to send, slide up to cancel** (blue when sending, red when cancelling), transcript sends directly with draft attachments; audio spectrum embedded in the button (no overlap with text).
- Image preview **in-app fullscreen layer** (close button / tap outside / Android back key) instead of `target="_blank"` (which could not return in WebView).
- Read-aloud voice: DeepSeek voices + **system voice** (device TextToSpeech, with browser Web Speech fallback).
- **Auto language**: follows system language (Chinese → 简体中文, anything else → English); manual choice persists.
- Icon: dual chat bubbles + orange spark on midnight — adaptive icon with content inside the safe zone; Android 12+ splash configured to avoid stale icon cache.
- Transitions: drawer slide in/out, modal/menu/panel/tooltip fade, reduced-motion respect.

### Compatibility & performance
- Build target Chrome 87 with polyfills (`Object.hasOwn`, `Array.at`, `String.at`); global error overlay; `onRenderProcessGone` rebuilds the WebView without crashing; crash log shown in Settings → About.
- Long sessions windowed (30 messages per batch + scroll load); `setRenderPriority(HIGH)`; inline first-paint background.
- `BUILD.md` + `docs/自检报告.md` document environment, signing, known limitations, and test evidence (95 unit tests, ~97% coverage of import logic, plus end-to-end browser checks).

## Build

See [BUILD.md](BUILD.md) (Chinese). Quick start: `pnpm install && pnpm type && pnpm lint && pnpm test`, then
`powershell -ExecutionPolicy Bypass -File .\android\build.ps1 -Mode release -StorePass <password>`.
Output: `android/Glintra-Chat-v1.2.apk`.

## License

[MIT](LICENSE) (same as upstream). Keystore and passwords are not committed.

这个项目纯用 AI 制作，避免不了一些 bug，代码层面用的是DeepSeek Harness，软件图标是豆包 AI 生成的

---

# 简体中文

Glintra-Chat 是一个安卓聊天 App，基于开源项目 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT）的前端改造：用 Android WebView 外壳把改造后的前端打包成可安装的 APK，保持「纯前端 + 无后端、数据存 IndexedDB」的设计。

## 基于什么

- **上游项目**：[deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo)（MIT）——完整的聊天界面、流式回复、深度思考、智能搜索、附件、语音输入/朗读、主题、多语言、历史导入导出。
- **参考实现**：[S-Neur/deepseek-api-app](https://github.com/S-Neur/deepseek-api-app)（MIT）——Android WebView 外壳的思路。
- **代码组织**：上游源码留在仓库根目录（改动尽量小，方便以后 rebase）；新增内容都在 `android/`（WebView 外壳、Manifest、资源、打包脚本）和 `BUILD.md`（环境、出包、签名、安装）。

## 增加了什么

### 安卓交付
- `app` = 自定义 WebView 外壳 + 前端资源；用 **aapt2 + javac + d8 + zipalign + apksigner** 手工打包（不用 Gradle），自签名含 **v2**；Android 10+（minSdk 29 / targetSdk 35），手机 + 平板自适应。
- 权限只有 `INTERNET` / `RECORD_AUDIO` / `MODIFY_AUDIO_SETTINGS`，不申请存储权限，导入导出走 SAF / MediaStore。
- 前端资源走固定自定义 https 源（`https://appassets.androidplatform.net`），origin 稳定，IndexedDB 数据不因更新失联。
- 导出走 JS 桥 → MediaStore「下载」目录；拍照 / 相册 / 文件走 SAF 并先复制到 app cache；拍照调用系统相机（不声明 `CAMERA` 权限）。

### 平板 / 大屏适配
- ≥840dp 双栏（左侧会话列表常驻 + 右侧对话区），手机保持抽屉单栏；正文列限宽 860px 居中；支持横竖屏 / 分屏 / DeX。
- 触摸优先：只靠 hover 才能用的交互都有点击入口；可点区域 ≥48dp；软键盘 insets；外接键盘 Enter 发送 / Shift+Enter 换行；系统字体 130%/150% 不撑破；不用固定 `100vh`（dvh / 视口高度方案）。

### 导入 / 导出（多格式）
- **Chatbox Markdown**（`.md`）导入：说话人白名单、`---` 处理、图片占位进附件、头部元信息、真实空 AI 回复保留以匹配「共 N 条」。
- **SimpleChat / Orbit Chat** 归档（`.zip`）：识别 `format=simplechat-archive`，解析 `markdown/*.md`（每文件一个会话），跳过巨大的 `backup.json`。
- **通用 JSON**（`.json`）：`messages` 数组含 `role`/`content`/附件，语法错误带行号。
- **替换 / 合并**双模式 + `sha256(标题 + 首条消息)` 去重；原子暂存提交，失败整体回滚；进度 + 统计（会话/消息/跳过）。
- **交接包**：设置里选择任意对话 → 选内容范围（最近 10/20/50 轮或全部）→ 可选人设 → 生成并**直接发送到新会话**（带安全发送上限，长对话不 OOM）。

### 模型与 API
- 模型切换（`deepseek-flash` / `deepseek-v4-pro`），持久化。
- **思考强度**（仅 DeepSeek）：low / high / max（`reasoning.effort`），只在 DeepSeek 源且开启思考时发送。
- **自定义 API 源**（OpenAI 兼容，可接 GLM / Qwen 等）：Base URL + 模型名；语音类功能仍走 DeepSeek。
- **账户余额**：设置 → 数据 显示 `/user/balance`（总额、充值、赠送），可刷新。

### 会话列表
- 重命名 / **置顶**（置顶分组 + 图钉，持久化）/ **多选**（批量删除）/ 删除——对齐 DeepSeek 官方菜单（无「分享」）。
- 会话很多时侧栏渐进渲染（每批 80 条 + 滚动加载）。
- 会话列表排序：置顶优先，其次按更新时间倒序。

### 交互与打磨
- 语音输入：点麦克风进入语音模式 → **按住说话、松开发送、上滑取消**（发送态蓝色、取消态红色），转写直接发送并带上草稿附件；录音频谱嵌在按钮内（不与文字重叠）。
- 图片预览改为**应用内全屏预览层**（关闭按钮 / 点空白 / Android 返回键），不再 `target="_blank"`（WebView 里回不来）。
- 朗读音色：DeepSeek 音色 + **系统语音**（设备自带 TTS，浏览器用 Web Speech 兜底）。
- **自动语言**：跟随系统语言（中文 → 简体中文，其他（含非中/英）→ 英文）；手动选择设置后优先。
- 图标：深色底双气泡 + 橙色星芒——标准自适应布局（内容在安全区内不切边），Android 12+ 启动画面显式配置，避免旧图标缓存。
- 过渡动画：抽屉滑入滑出、弹窗/菜单/面板/提示淡入，支持减少动态效果。

### 兼容性与性能
- 构建目标 Chrome 87 + polyfill（`Object.hasOwn` / `Array.at` / `String.at`）；全局错误兜底；`onRenderProcessGone` 重建 WebView 不闪退；崩溃日志在设置「关于」查看。
- 长会话窗口化（每批 30 条 + 滚动加载）；`setRenderPriority(HIGH)`；首屏内联背景防白闪。
- `BUILD.md` + `docs/自检报告.md` 记录环境、签名、已知限制与测试证据（95 个单测、导入逻辑覆盖率约 97%，加浏览器端到端验证）。

## 构建

见 [BUILD.md](BUILD.md)。快速开始：`pnpm install && pnpm type && pnpm lint && pnpm test`，
然后 `powershell -ExecutionPolicy Bypass -File .\android\build.ps1 -Mode release -StorePass <密码>`。
产物：`android/Glintra-Chat-v1.2.apk`。

## License

[MIT](LICENSE)（与上游一致）。keystore 与密码不入库。

这个项目纯用 AI 制作，避免不了一些 bug，代码层面用的是DeepSeek Harness，软件图标是豆包 AI 生成的

