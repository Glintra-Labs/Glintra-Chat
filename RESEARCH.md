# 调研结论（§3 输出）

> 基于上游 main 分支（2026-12 快照）。本文件记录调研结论与实施计划，供确认。

## 1. 现状速览

- 纯前端：rspack + React 18 + TypeScript + zustand + idb（IndexedDB）。
- 脚本：`pnpm type`（tsc）/ `lint`（oxlint）/ `format`（oxfmt）/ `build`（rspack）。
- 无测试框架（任务书要求新增单测，将引入 vitest）。
- 无 Electron/桌面版；项目结构天然适合「前端源码 + android/ 外壳」组织。

## 2. 导入导出实现位置

| 职责                   | 文件                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------- |
| 导入导出入口、串行队列 | `src/services/chat/backup.ts`（`importHistory` / `exportHistory` / `clearHistory`）    |
| 覆盖导入主流程         | `src/services/chat/history/importArchive.ts`（`checkArchiveFormat` → `importArchive`） |
| ZIP 读取/魔数          | `src/services/chat/history/zipReader.ts`（`isZipFile`）                                |
| 格式字段与校验         | `src/services/chat/history/format.ts` / `schema.ts`                                    |
| 归档 ↔ 本地转换        | `src/services/chat/history/toLocal.ts` / `toArchive.ts`                                |
| 中文归档格式文档       | `src/services/chat/history/README.md`                                                  |
| 导出组装               | `src/services/chat/history/exportArchive.ts`                                           |
| 导入 UI                | `src/components/settings/SettingsDialog.tsx`（`ImportHistory`，accept 仅 `.zip`）      |

## 3. conversation / message 数据结构（`src/services/chat/types.ts`）

```ts
Session        { id, title, createdAt, updatedAt, messages: Message[], rootMessageId? }
UserMessage    { id, role:'user', content, files: FileAttachment[], createdAt }
AssistantMessage { id, role:'assistant', createdAt, model, thinking?, search?,
                   latestReminder?, prefix, status, blocks: ReplyBlock[], ... }
FileAttachment { id, serverId, name, size, isImage, mimeType }
```

- 分支树：`parentId` / `selectedChildId`（`branches.ts`）；`normalizeSession` 把线性列表规范化为单分支 —— 导入适配器产出线性消息即可。
- 关键约定：**导入的 assistant 回复必须 `prefix: false`、`status:'done'`、`model:null`、`blocks:[{type:'text',text}]`**（见 `toLocal.ts` 先例），否则会进入续写/请求上下文产生错误。

## 4. IndexedDB 层（`src/services/chat/db.ts`）

- 存储：`sessions` / `sessionSummaries` / `files` / `sessionsStaging` / `filesStaging`。
- 覆盖导入机制：写 staging → `commitStaging()` 在同一事务原子替换 + 清空 staging，**失败自动整体回滚**。
- 合并导入直接复用：把现有 sessions 读入 staging（保留 fileIds 原件），再追加新会话 → `commitStaging()` → 天然满足「合并失败整体回滚」。
- `replaceHistory(write)`（`store.ts`）负责：停止生成、锁定交互、清 staging、提交、刷新内存状态。

## 5. 校验流程（现有 ZIP 导入）

1. `backup.importHistory` 进串行队列；`checkArchiveFormat` 读首条目 manifest 校验版本，失败不中断生成。
2. `replaceHistory`：停止所有生成 → 清 staging → `importArchive` 流式写入 staging（进度回调 `(processed,total)` 按会话数）→ `commitStaging` 原子替换 → 刷新 store。
3. 失败：清 staging，保留原记录；UI 显示固定文案 `BackupError.key`。

## 6. UI / i18n 约定

- 导入 UI：选文件 → 覆盖确认弹窗 → 进度条（processed/total，按会话）+ 状态文案。
- 错误文案：`BackupError(key)` → i18n key；**行号报错需扩展**（用 `TranslationParams` 传 `{line}`、`{reason}`）。
- i18n：`src/i18n/zh.ts` + `en.ts` 平铺 key，两边必须同步加。

## 7. 平板相关现状

- 布局：`App.tsx` + `viewport.ts`（`useIsMobile` = 宽度 < 768px）；移动端 `MobileSider` 抽屉，桌面端常驻 `Sider` → **≥840dp 双栏可复用桌面布局**。
- Enter 发送 / Shift+Enter 换行：已实现（`ChatInput.tsx` onKeyDown + isComposing 保护）。
- 草稿：**仅内存**（zustand）→ 配置变更不丢草稿依赖 Android 侧 `configChanges` 处理（不重建 Activity）+ `WebView.saveState/restoreState` 兜底。
- 语音：`useVoiceInput` + `recorder`；WebView 需 Android 侧动态申请 `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS`，`onPermissionRequest` 放行麦克风。
- 导出：`<a download>` + blob（`SettingsDialog.tsx`）→ Android 需改造为 JS 桥 → Java → MediaStore。
- 待查：`100vh` 用法、hover-only 交互（Tooltip）、正文宽度限制 —— 平板适配时逐条处理。

## 8. 实施计划（任务书 §8 顺序）

1. **P0-1 分发器**：`backup.ts` 按扩展名 + 魔数分发 `.zip`（原逻辑不动）/ `.md`（Chatbox 适配器）/ `.json`（通用适配器）/ 其他报错列支持格式。
2. **P0-2 Chatbox MD 适配器**：`history/chatboxMd.ts`，任务书 4 个正则 + 白名单切分 + 循环末尾再 push + 图片占位进 attachments（`available:false` 语义 = 无原件、`serverId:null`、isImage 按占位判定）+ 边界处理。
3. **P0-3 JSON 适配器**：`history/genericJson.ts`，role 白名单、空消息跳过。
4. **P0-4 模式**：替换（现状）/ 合并（读现有→staging 追加→提交，回滚免费获得）；去重 key `sha256(title + 首条消息内容)`。
5. **P0-5 进度报错**：进度复用现有进度条（按消息数）；错误带行号 + 原因；完成统计（会话数/消息数/跳过数）。
6. **P1 交接包**：设置页「生成交接包」导出 .md；导入识别交接包 → 新建会话全文为首条 user 消息。
7. **平板适配**：双栏 ≥840dp、正文 max-width 860px 居中、dvh、hover→click、48dp 点击区、字体放大、分屏草稿。
8. **Android 外壳 + 打包**：`android/`（Manifest、MainActivity、build 脚本），aapt2+javac+d8+zipalign+apksigner 手工出包，自签名 v2。
9. **质量门禁**：vitest 单测（MD 适配器 10 用例 + JSON + 去重 + 回滚，≥90%）、type/lint/format/build 全过、BUILD.md、自检报告。

> 说明：`小D999.md` 真实文件当前不在本机（Downloads/工作区均未找到）；单测将用构造 fixture（含标题、元信息、加粗小标题、图片占位、CRLF 变体），真实文件用例做成「若提供则运行」的集成用例，并在自检报告中如实标注。
