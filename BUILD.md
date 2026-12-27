# BUILD.md — chat-demo Android 打包指南

本项目 = `deepseek-ai/chat-demo` 上游源码（改动尽量小，便于上游 rebase）+ 新增的
`/android/` WebView 外壳。纯前端静态项目，数据存 IndexedDB；APK 用
**aapt2 + javac + d8 + zipalign + apksigner** 手工打包，不用 Gradle。

## 1. 环境要求

| 组件           | 要求                                                     | 说明                                    |
| -------------- | -------------------------------------------------------- | --------------------------------------- |
| Node.js + pnpm | Node ≥ 18（本机 v24）                                    | 前端构建（rspack）                      |
| JDK            | 21（`D:\DSH\tools\jdk21\jdk-21.0.12.1+1`）               | javac / keytool / d8 / apksigner 运行时 |
| Android SDK    | build-tools 35.0.0、platforms;android-35、platform-tools | 无需完整 Android Studio                 |

SDK 组件下载（如未就绪）：

```powershell
mkdir D:\DSH\tools\android-sdk
# build-tools 35.0.0
Invoke-WebRequest https://dl.google.com/android/repository/build-tools_r35_windows.zip -OutFile bt.zip
# platform 35（含 android.jar）
Invoke-WebRequest https://dl.google.com/android/repository/platform-35_r01.zip -OutFile pf.zip
# platform-tools（adb，安装/调试用）
Invoke-WebRequest https://dl.google.com/android/repository/platform-tools-latest-windows.zip -OutFile pt.zip
```

解压成以下结构（`build.ps1` 默认查找这些位置，可用 `-Sdk` / `-Jdk` 覆盖）：

```
D:\DSH\tools\android-sdk\build-tools\35.0.0\   (aapt2.exe / zipalign.exe / apksigner.jar / d8.jar)
D:\DSH\tools\android-sdk\platforms\android-35\android.jar
D:\DSH\tools\android-sdk\platform-tools\adb.exe
```

## 2. 前端构建与出包

```powershell
# 前端依赖
pnpm install
# 质量门禁（提交前全跑）
pnpm type && pnpm lint && pnpm test

# 出 debug 包（给平板试装用；自动生成 debug keystore）
powershell -ExecutionPolicy Bypass -File .\android\build.ps1 -Mode debug

# 出 release 包（自签名正式包）
$env:CHATDEMO_STORE_PASS = '<你的 keystore 密码>'
powershell -ExecutionPolicy Bypass -File .\android\build.ps1 -Mode release
```

参数：`-NoVersionBump` 重打不递增版本号；`-SkipFrontend` 跳过前端构建（dist 已就绪）。
- `versionCode` 每次打包自动递增（`version.properties` 的 `code=`，用于覆盖安装）。
- 用户可见版本名从 `version.properties` 的 `name=` 读取（如 `1.2.1`）；**每次发版把最后一位 +1**（`1.2.1 → 1.2.2 → ...`），需要改主版本时再改。
- 产物：`android/Glintra-Chat-v<name>.apk`（正式）/ `android/Glintra-Chat-debug-v<name>.apk`（调试），
  当前为 `android/Glintra-Chat-v1.2.1.apk`。
- 设置页「关于」里可见版本名与 versionCode。

产物（**软件名 + 版本号**）：`android/Glintra-Chat-v1.2.1.apk`（正式）/ `android/Glintra-Chat-debug-v1.2.1.apk`（调试）。
打包时会清理旧的 `app-release.apk` / `app-debug.apk`，避免新旧混淆。

## 3. 签名管理（重要）

- release keystore：`android/keystore/chatdemo.keystore`（**不入库**，.gitignore 已排除）。
  首次出包时自动生成（RSA 2048，有效期 10000 天）；密码通过 `-StorePass/-KeyPass` 或
  环境变量 `CHATDEMO_STORE_PASS` / `CHATDEMO_KEY_PASS` 传入，**密码不写入任何脚本**。
- **同一包名（com.chatdemo.app）必须始终使用同一个 keystore**：换 keystore 会导致
  覆盖安装报签名不一致，只能卸载重装（IndexedDB 数据全丢）。请备份
  `chatdemo.keystore` 与其密码（本地副本见 keystore/README.txt，同样不入库）。
- 签名含 **v2**（Android 11+ 强制）。build-tools 35 的 apksigner 在 v2+v3 同开时只写
  v3 块，因此脚本显式关闭 v3 保证 v2 块存在（minSdk 29 的设备全部支持 v2）。

## 4. 安装

```powershell
adb install -r .\android\Glintra-Chat-v1.2.1.apk
# 或直接把 APK 传到设备/平板上点击安装（允许未知来源）
```

Android 10+（API 29–35），arm64 设备；平板横竖屏、分屏均可用。

## 5. Android 侧关键实现（对应任务书七条基础坑）

1. 前端资源走 `https://appassets.androidplatform.net`（`MainActivity.interceptAsset`
   把 `/assets/` 映射到 APK assets、`/cache/` 映射到 app cache；纯平台 API，无 androidx），
   不用 file://；域名固定 → origin 稳定 → IndexedDB 数据不因域名变化失联。
2. 文件选择（`onShowFileChooser`）先把 SAF 选中的文件复制到 app cache，再经
   `CacheFileProvider` 以 content:// 交给 WebView，避免 content provider 随机读慢。
3. `RECORD_AUDIO` + `MODIFY_AUDIO_SETTINGS` 一并动态申请（否则麦克风 NotReadableError）。
4. 导出下载走 JS 桥 `AndroidBridge.downloadFile` → MediaStore「下载」目录。
5. 返回键交给页面导航栈：前端 `useBackHandler` 同步栈深度（`backDepthChanged`），
   Java 侧深度 >0 时 `window.__dshGoBack()` 关面板，否则退出。
6. origin 稳定（见 1）。
7. WebView 版本 < 87 提示更新系统 WebView，但不阻断加载。
8. **拍照**：`input[type=file][capture=environment]` → `onShowFileChooser` 的
   `FileChooserParams.isCaptureEnabled()` → 系统相机 `ACTION_IMAGE_CAPTURE`，输出写入
   app cache（CacheFileProvider 支持写模式）。**不声明 CAMERA 权限**（系统相机 App 拍照无需权限，
   也符合任务书权限清单）；相机不可用时 Toast 提示。
9. **图库**：`input[type=file][accept=image/*][multiple]` → SAF 系统选择器（含相册缩略图）。

跨版本清单：minSdk 29/targetSdk 35；`<queries>` 声明 webview 包；`exported="true"` 显式；
Android 13+ 返回键用 OnBackInvokedDispatcher；edge-to-edge 按 WindowInsets 加 padding；
`configChanges` 全量声明 + `WebView.saveState/restoreState` 兜底，旋转/分屏不丢草稿。

## 6. JS 桥约定（与 src/services/nativeBridge.ts 同步）

| 方法                    | 签名                                      | 用途                              |
| ----------------------- | ----------------------------------------- | --------------------------------- |
| downloadFile            | `(base64, fileName, mimeType) => boolean` | 导出写入下载目录                  |
| getAppVersion           | `() => string`                            | 设置页「关于」                    |
| getWebViewVersionString | `() => string`                            | 设置页「关于」展示系统 WebView 版本 |
| backDepthChanged        | `(depth: number) => void`                 | 返回键栈深度同步                  |
| speak                   | `(text) => boolean`                       | 系统自带 TTS 朗读（「系统语音」） |
| stopSpeak               | `() => void`                              | 停止系统 TTS                      |

系统 TTS 读完/出错时 Java 回调 `window.__dshTtsDone()`，页面据此复位朗读按钮。

## 7. 目录结构

```
/               chat-demo 上游源码（改动尽量小）
/android/       WebView 外壳：AndroidManifest.xml、MainActivity.java、
                CacheFileProvider.java、res/、build.ps1、version.properties
/BUILD.md       本文件
/RESEARCH.md    调研结论与实施计划
/tests/         单元测试（vitest，覆盖率 ≥90%）
```
