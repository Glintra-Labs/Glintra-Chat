package com.chatdemo.app;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * WebView 外壳：加载 https://appassets.androidplatform.net/assets/index.html。
 *
 * 关键决策（七条基础坑 / 跨版本清单）：
 * 1. 前端资源走自定义 https 源（WebViewClient 拦截 /assets/ 映射到 APK assets、
 *    /cache/ 映射到 app cache），不用 file://（Origin 为 null、IndexedDB 会失效）；
 *    域名固定，origin 稳定，数据不会失联。纯平台 API，无 androidx 依赖。
 * 2. 文件选择（onShowFileChooser）先把 content provider 文件复制到 app cache，
 *    经 CacheFileProvider 以 content:// 交给 WebView，避免随机读慢。
 * 3. RECORD_AUDIO + MODIFY_AUDIO_SETTINGS 一并动态申请，否则 getUserMedia 报 NotReadableError。
 * 4. 导出下载走 AndroidBridge.downloadFile → MediaStore「下载」目录。
 * 5. 返回键交给页面导航栈：JS 用 backDepthChanged 同步栈深度，depth>0 时先关面板。
 * 6. 渲染进程崩溃（OOM 等）时 onRenderProcessGone 重建 WebView，App 不闪退；
 *    崩溃信息写入 last-crash.log，设置页「关于」可查看。
 * 7. WebView 版本信息只展示不弹窗（设置页「关于」）。
 * 13(33) 返回键用 OnBackInvokedDispatcher（API 33+），低版本回退 onBackPressed。
 * 15(35) edge-to-edge 按 WindowInsets 加 padding，不用 opt-out。
 */
public class MainActivity extends Activity {

    private static final String HOST = "appassets.androidplatform.net";
    private static final String BASE_URL = "https://" + HOST;
    private static final int REQ_RECORD = 1001;
    private static final int REQ_PICK = 1002;
    private static final int REQ_CAPTURE = 1003;

    private WebView webView;
    private FrameLayout rootLayout;
    /** JS 同步的页面导航栈深度：>0 时返回键先关面板/抽屉。 */
    private volatile int backDepth = 0;
    private PermissionRequest pendingPermissionRequest;
    private ValueCallback<Uri[]> fileChooserCallback;
    /** 拍照输出 URI：系统相机写入 cache 后回传给 WebView。 */
    private Uri pendingCameraUri;
    /** 系统自带 TTS：朗读「系统语音」音色用，不依赖网络与 API Key。 */
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        rootLayout = new FrameLayout(this);
        setContentView(rootLayout);

        // API 35 强制 edge-to-edge：系统栏 inset 转成根容器 padding，
        // 配合 adjustResize 处理键盘 insets（不双算）。
        rootLayout.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            } else {
                view.setPadding(
                        insets.getSystemWindowInsetLeft(),
                        insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(),
                        insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        rootLayout.requestApplyInsets();

        installCrashHandler();
        setupWebView();

        // Android 13+ 返回键走 OnBackInvokedDispatcher；12 及以下回退 onBackPressed()。
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }

        // 配置变更（旋转/分屏/DeX）不重建 Activity；系统强杀后的重建用 restoreState 兜底，
        // 避免丢页面状态与未发送草稿。
        if (savedInstanceState != null) {
            WebBackForwardList history = webView.restoreState(savedInstanceState);
            if (history == null || history.getSize() == 0) {
                webView.loadUrl(BASE_URL + "/assets/index.html");
            }
        } else {
            webView.loadUrl(BASE_URL + "/assets/index.html");
        }

        initSystemTts();
    }

    /**
     * 创建并配置 WebView（首次启动与渲染进程崩溃后重建共用）。
     * 渲染进程 OOM 被系统杀掉时，Android 默认会终止整个应用（表现为闪退）；
     * 这里配合 onRenderProcessGone 重建 WebView，App 不退出，数据（IndexedDB）不受影响。
     */
    private void setupWebView() {
        webView = new WebView(this);
        rootLayout.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        // 渲染优先级：滚动与流式输出更流畅（API 18+，旧系统忽略）
        settings.setRenderPriority(WebSettings.RenderPriority.HIGH);

        // 加载完成前用浅色背景，避免 WebView 默认白屏闪烁
        webView.setBackgroundColor(0xFFFFFFFF);

        // 前端资源走固定 https 域名（坑 #1 / #6）：/assets/ 映射到 APK assets/web，
        // /cache/ 映射到 app cache；其余 URL（api.deepseek.com 等）正常走网络。
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return interceptAsset(request.getUrl());
            }

            /** 真机排查用：加载失败时写入 logcat（tag: ChatDemo）。 */
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, android.webkit.WebResourceError error) {
                android.util.Log.e("ChatDemo", "resource error: " + request.getUrl()
                        + " code=" + error.getErrorCode() + " desc=" + error.getDescription());
            }

            /**
             * 渲染进程崩溃（OOM 等）或被系统回收：记录日志 + 重建 WebView + 返回 true，
             * 阻止 Android 默认「整个应用崩溃」的行为。
             */
            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                boolean crashed = detail.didCrash();
                android.util.Log.e("ChatDemo", "render process gone: didCrash=" + crashed);
                writeCrashLog("WebView 渲染进程崩溃或被系统回收（didCrash=" + crashed + "）");
                Toast.makeText(MainActivity.this, "页面已自动重启，聊天记录不会丢失", Toast.LENGTH_LONG).show();
                // 清理指向旧 WebView 的悬挂状态，避免新 WebView 收到已失效的回调
                if (fileChooserCallback != null) {
                    try {
                        fileChooserCallback.onReceiveValue(null);
                    } catch (Exception ignored) {
                        // 旧回调已失效
                    }
                    fileChooserCallback = null;
                }
                pendingPermissionRequest = null;
                pendingCameraUri = null;
                backDepth = 0;
                rootLayout.removeView(view);
                view.destroy();
                setupWebView();
                webView.loadUrl(BASE_URL + "/assets/index.html");
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                boolean needsAudio = false;
                for (String resource : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                        needsAudio = true;
                        break;
                    }
                }
                if (needsAudio && !hasRecordPermission()) {
                    // 先动态申请（含 MODIFY_AUDIO_SETTINGS），通过后再授权给页面。
                    pendingPermissionRequest = request;
                    requestPermissions(new String[]{
                            android.Manifest.permission.RECORD_AUDIO,
                            android.Manifest.permission.MODIFY_AUDIO_SETTINGS
                    }, REQ_RECORD);
                } else {
                    request.grant(request.getResources());
                }
            }

            /** 文件选择：SAF 选择后复制到 app cache（坑 #2），再交给 WebView。 */
            @Override
            public boolean onShowFileChooser(
                    WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileChooserCallback != null) {
                    try {
                        fileChooserCallback.onReceiveValue(null);
                    } catch (Exception error) {
                        android.util.Log.e("ChatDemo", "previous chooser callback failed", error);
                    }
                    fileChooserCallback = null;
                }
                // input 带 capture 属性（拍照）时，直接启动系统相机。
                if (params != null && params.isCaptureEnabled()) {
                    // 相机流程进行中（双击等）：拒绝重复请求，避免重复启动相机崩溃。
                    if (pendingCameraUri != null) {
                        android.util.Log.w("ChatDemo", "camera already in progress, ignore");
                        callback.onReceiveValue(null);
                        return true;
                    }
                    return startCamera(callback);
                }
                fileChooserCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                String[] acceptTypes = params != null ? params.getAcceptTypes() : null;
                if (acceptTypes != null && acceptTypes.length > 0) {
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes);
                    intent.setType(acceptTypes[0]);
                }
                boolean multiple = params != null
                        && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE;
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
                try {
                    startActivityForResult(intent, REQ_PICK);
                } catch (Exception error) {
                    fileChooserCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                return true;
            }
        });

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");
    }

    /** 安装未捕获异常处理器：把 Java 崩溃堆栈写入文件，设置页「关于」可查看。 */
    private void installCrashHandler() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            java.io.StringWriter buffer = new java.io.StringWriter();
            throwable.printStackTrace(new java.io.PrintWriter(buffer));
            String stack = buffer.toString();
            writeCrashLog("Java 崩溃：\n" + stack.substring(0, Math.min(4000, stack.length())));
            if (previous != null) {
                previous.uncaughtException(thread, throwable);
            }
        });
    }

    /** 覆盖写入最近一次崩溃信息（供设置页「关于」展示，便于用户反馈）。 */
    private void writeCrashLog(String message) {
        try {
            File file = new File(getFilesDir(), "last-crash.log");
            try (java.io.PrintWriter writer = new java.io.PrintWriter(new java.io.FileWriter(file, false))) {
                writer.println(new java.util.Date().toString());
                writer.println(message);
            }
        } catch (Exception ignored) {
            // 记录日志失败不影响主流程
        }
    }

    /** 读取最近一次崩溃信息（最多 3000 字符）。 */
    private String readCrashLog() {
        try {
            File file = new File(getFilesDir(), "last-crash.log");
            if (!file.isFile()) {
                return "";
            }
            StringBuilder text = new StringBuilder();
            try (java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.FileReader(file))) {
                String line;
                while ((line = reader.readLine()) != null && text.length() < 3000) {
                    text.append(line).append('\n');
                }
            }
            return text.toString();
        } catch (Exception error) {
            return "";
        }
    }

    /** 初始化系统 TTS 引擎（朗读「系统语音」音色）；完成时回调页面恢复朗读按钮状态。 */
    private void initSystemTts() {
        tts = new TextToSpeech(this, status -> {
            if (status != TextToSpeech.SUCCESS || tts == null) {
                android.util.Log.e("ChatDemo", "system TTS init failed: " + status);
                return;
            }
            ttsReady = true;
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override
                public void onStart(String utteranceId) {
                    // 无需处理
                }

                @Override
                public void onDone(String utteranceId) {
                    if ("read-aloud-last".equals(utteranceId)) {
                        notifyTtsFinished();
                    }
                }

                @Override
                public void onError(String utteranceId) {
                    if ("read-aloud-last".equals(utteranceId)) {
                        notifyTtsFinished();
                    }
                }
            });
        });
    }

    /** 朗读结束（读完或出错）：通知页面把朗读按钮复位。 */
    private void notifyTtsFinished() {
        runOnUiThread(() -> webView.evaluateJavascript(
                "window.__dshTtsDone && window.__dshTtsDone()", null));
    }

    /** 文本是否以中文为主（决定系统 TTS 的语言）。 */
    private boolean hasCjk(String text) {
        for (int i = 0; i < Math.min(text.length(), 200); i += 1) {
            char c = text.charAt(i);
            if (c >= 0x4E00 && c <= 0x9FFF) {
                return true;
            }
        }
        return false;
    }

    /** 按系统 TTS 单次长度上限切分长文本。 */
    private List<String> splitForTts(String text) {
        int max = Math.min(3500, TextToSpeech.getMaxSpeechInputLength());
        List<String> chunks = new ArrayList<>();
        for (int start = 0; start < text.length(); start += max) {
            chunks.add(text.substring(start, Math.min(start + max, text.length())));
        }
        return chunks;
    }

    private boolean hasRecordPermission() {
        return checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * 自实现固定 https 源的资源服务（平台 API，无 androidx 依赖）。
     * APK 内资源结构：assets/web/<dist>，因此 /assets/* 与 /static/* 都映射到 assets/web/*。
     * 注意：host 匹配但资源不存在时必须返回 404 响应而不是 null——返回 null 会让 WebView
     * 回退到真实网络请求，自定义域名无法解析就会显示 ERR_NAME_NOT_RESOLVED。
     */
    private WebResourceResponse interceptAsset(Uri uri) {
        if (!HOST.equals(uri.getHost())) {
            return null;
        }
        String path = uri.getPath();
        if (path == null) {
            return null;
        }
        if (path.startsWith("/cache/")) {
            try {
                File file = new File(getCacheDir(), path.substring("/cache/".length()));
                if (!file.isFile()) {
                    return notFound(path, "cache file missing", null);
                }
                return new WebResourceResponse(mimeOf(file.getName()), encodingOf(file.getName()),
                        new FileInputStream(file));
            } catch (IOException error) {
                return notFound(path, "cache read failed", error);
            }
        }
        String relative = path.startsWith("/assets/") ? path.substring("/assets/".length()) : path;
        // 双保险：按 APK 实际结构先找 web/ 前缀，再退到 assets 根，兼容不同打包布局。
        String[] candidates = {"web/" + relative, relative};
        IOException lastError = null;
        for (String candidate : candidates) {
            try {
                InputStream input = getAssets().open(candidate);
                return new WebResourceResponse(mimeOf(candidate), encodingOf(candidate), input);
            } catch (IOException error) {
                lastError = error;
            }
        }
        return notFound(path, "asset missing", lastError);
    }

    /** 资源不存在：返回带诊断信息的 404，避免 WebView 回退网络，同时方便真机排查。 */
    private WebResourceResponse notFound(String path, String reason, IOException error) {
        StringBuilder body = new StringBuilder("404\n");
        body.append("path=").append(path).append('\n');
        body.append("reason=").append(reason).append('\n');
        if (error != null) {
            body.append("error=").append(error).append('\n');
        }
        try {
            body.append("assets root=")
                    .append(java.util.Arrays.toString(getAssets().list("")))
                    .append('\n');
        } catch (IOException ignored) {
            body.append("assets root unavailable\n");
        }
        android.util.Log.e("ChatDemo", body.toString());
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                java.util.Collections.singletonMap("Content-Type", "text/plain; charset=utf-8"),
                new java.io.ByteArrayInputStream(
                        body.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    private String encodingOf(String fileName) {
        String mime = mimeOf(fileName);
        return mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json")
                || mime.contains("svg") ? "UTF-8" : null;
    }

    private String mimeOf(String fileName) {
        int dot = fileName.lastIndexOf('.');
        String extension = dot >= 0 ? fileName.substring(dot + 1).toLowerCase() : "";
        // WebView 严格要求 JS/CSS/WASM/字体的 MIME，MimeTypeMap 缺失时用映射兜底。
        switch (extension) {
            case "html":
                return "text/html";
            case "js":
                return "application/javascript";
            case "mjs":
                return "application/javascript";
            case "css":
                return "text/css";
            case "json":
                return "application/json";
            case "svg":
                return "image/svg+xml";
            case "woff":
                return "font/woff";
            case "woff2":
                return "font/woff2";
            case "ttf":
                return "font/ttf";
            case "wasm":
                return "application/wasm";
            default:
                String mapped = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
                return mapped != null ? mapped : "application/octet-stream";
        }
    }

    /** 返回键逻辑（坑 #5）：页面导航栈深度 >0 时先交给页面关面板/抽屉/回主页。 */
    private void handleBack() {
        if (backDepth > 0) {
            webView.evaluateJavascript("window.__dshGoBack && window.__dshGoBack()", null);
            return;
        }
        finish();
    }

    /** API 29–32 的返回键入口；33+ 由 OnBackInvokedCallback 处理。 */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_RECORD || pendingPermissionRequest == null) {
            return;
        }
        PermissionRequest request = pendingPermissionRequest;
        pendingPermissionRequest = null;
        boolean granted = true;
        for (int result : grantResults) {
            granted &= result == PackageManager.PERMISSION_GRANTED;
        }
        if (granted) {
            request.grant(request.getResources());
        } else {
            request.deny();
        }
    }

    /** 拍照：启动系统相机写入 app cache（不声明 CAMERA 权限，走系统相机 App）。 */
    private boolean startCamera(ValueCallback<Uri[]> callback) {
        // 失败路径统一返回 true 并回调 null：若返回 false，WebView 会自行处理
        // capture 请求，部分内核的默认实现会在无对应 UI 时崩溃。
        try {
            Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            if (intent.resolveActivity(getPackageManager()) == null) {
                android.util.Log.e("ChatDemo", "camera: no camera app available");
                Toast.makeText(this, "未找到可用的相机应用", Toast.LENGTH_SHORT).show();
                callback.onReceiveValue(null);
                return true;
            }
            File photo = new File(getCacheDir(), "camera-" + UUID.randomUUID() + ".jpg");
            Uri outputUri = CacheFileProvider.uriFor(photo.getName());
            intent.putExtra(MediaStore.EXTRA_OUTPUT, outputUri);
            intent.addFlags(
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            pendingCameraUri = outputUri;
            fileChooserCallback = callback;
            startActivityForResult(intent, REQ_CAPTURE);
            return true;
        } catch (Exception error) {
            android.util.Log.e("ChatDemo", "camera start failed", error);
            Toast.makeText(this, "无法打开相机：" + error.getClass().getSimpleName(), Toast.LENGTH_LONG).show();
            pendingCameraUri = null;
            fileChooserCallback = null;
            callback.onReceiveValue(null);
            return true;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_CAPTURE) {
            Uri photo = pendingCameraUri;
            pendingCameraUri = null;
            ValueCallback<Uri[]> callback = fileChooserCallback;
            fileChooserCallback = null;
            if (callback == null) {
                return;
            }
            if (resultCode == RESULT_OK && photo != null) {
                File file = new File(getCacheDir(), photo.getLastPathSegment());
                if (file.isFile() && file.length() > 0) {
                    callback.onReceiveValue(new Uri[]{photo});
                } else {
                    Toast.makeText(this, "拍照失败，请重试", Toast.LENGTH_SHORT).show();
                    callback.onReceiveValue(null);
                }
            } else {
                callback.onReceiveValue(null);
            }
            return;
        }
        if (requestCode != REQ_PICK || fileChooserCallback == null) {
            return;
        }
        ValueCallback<Uri[]> callback = fileChooserCallback;
        fileChooserCallback = null;
        if (resultCode != RESULT_OK || data == null) {
            callback.onReceiveValue(null);
            return;
        }
        List<Uri> selected = new ArrayList<>();
        if (data.getClipData() != null) {
            for (int index = 0; index < data.getClipData().getItemCount(); index += 1) {
                selected.add(data.getClipData().getItemAt(index).getUri());
            }
        } else if (data.getData() != null) {
            selected.add(data.getData());
        }
        List<Uri> cached = new ArrayList<>();
        for (Uri uri : selected) {
            Uri copy = copyToCache(uri);
            if (copy != null) {
                cached.add(copy);
            }
        }
        callback.onReceiveValue(cached.toArray(new Uri[0]));
    }

    /** content provider 随机读慢（实测 46 字节 30ms），先把文件整体复制到 cache。 */
    private Uri copyToCache(Uri source) {
        try {
            String displayName = queryDisplayName(source);
            File target = new File(getCacheDir(), safeFileName(displayName));
            try (InputStream input = getContentResolver().openInputStream(source);
                 OutputStream output = new FileOutputStream(target)) {
                if (input == null) {
                    return null;
                }
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = input.read(buffer)) > 0) {
                    output.write(buffer, 0, read);
                }
            }
            return CacheFileProvider.uriFor(target.getName());
        } catch (IOException error) {
            return null;
        }
    }

    /** 保留原文件名（附件显示原名），去掉非法字符并追加短随机串避免重名。 */
    private String safeFileName(String name) {
        String base = (name == null || name.trim().isEmpty()) ? "file" : name.trim();
        int dot = base.lastIndexOf('.');
        String stem = dot > 0 ? base.substring(0, dot) : base;
        String ext = dot > 0 ? base.substring(dot) : "";
        stem = stem.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        if (stem.length() > 80) {
            stem = stem.substring(0, 80);
        }
        String unique = UUID.randomUUID().toString().substring(0, 8);
        return stem + "-" + unique + ext;
    }

    private String queryDisplayName(Uri uri) {
        try (android.database.Cursor cursor = getContentResolver().query(
                uri, new String[]{android.provider.OpenableColumns.DISPLAY_NAME},
                null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int column = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                if (column >= 0) {
                    return cursor.getString(column);
                }
            }
        } catch (Exception ignored) {
            // 拿不到文件名时用空名，仅影响缓存文件的扩展名。
        }
        return null;
    }

    /**
     * WebView 内核版本信息（仅展示，不弹窗）：
     * 返回系统 WebView 包的 versionName；部分厂商（如华为）的包版本号与 Chromium 内核版本无关，
     * 真实内核版本由前端从 navigator.userAgent 的 Chrome/xxx 解析，设置页「关于」展示。
     */
    private String webViewVersionString() {
        try {
            PackageInfo info = WebView.getCurrentWebViewPackage();
            if (info == null) {
                info = getPackageManager().getPackageInfo("com.google.android.webview", 0);
            }
            return info.versionName == null ? "" : info.versionName;
        } catch (Exception error) {
            return "";
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    protected void onPause() {
        webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
        }
        webView.destroy();
        super.onDestroy();
    }

    /** 与前端 src/services/nativeBridge.ts 约定的 JS 桥，方法签名保持同步。 */
    private class AndroidBridge {

        /** 导出文件到系统「下载」目录（坑 #4：替代 <a download> + blob）。 */
        @android.webkit.JavascriptInterface
        public boolean downloadFile(String base64, String fileName, String mimeType) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
                values.put(MediaStore.MediaColumns.MIME_TYPE,
                        mimeType == null || mimeType.isEmpty() ? "application/octet-stream" : mimeType);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri collection = Build.VERSION.SDK_INT >= 34
                        ? MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                        : MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                Uri uri = getContentResolver().insert(collection, values);
                if (uri == null) {
                    return false;
                }
                try (OutputStream output = getContentResolver().openOutputStream(uri)) {
                    if (output == null) {
                        return false;
                    }
                    output.write(data);
                }
                return true;
            } catch (Exception error) {
                return false;
            }
        }

        /** 设置页「关于」展示的版本名（build.ps1 注入 1.0.<versionCode>）。 */
        @android.webkit.JavascriptInterface
        public String getAppVersion() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                return info.versionName;
            } catch (Exception error) {
                return "unknown";
            }
        }

        /** 页面导航栈深度变化时由 JS 同步，返回键据此决定先关面板还是退出。 */
        @android.webkit.JavascriptInterface
        public void backDepthChanged(int depth) {
            backDepth = Math.max(0, depth);
        }

        /** 系统 WebView 包的版本名（仅展示，不用于判断内核能力）。 */
        @android.webkit.JavascriptInterface
        public String getWebViewVersionString() {
            return MainActivity.this.webViewVersionString();
        }

        /** 系统自带 TTS 朗读：返回是否已开始（引擎未就绪返回 false）。 */
        @android.webkit.JavascriptInterface
        public boolean speak(String text) {
            if (tts == null || !ttsReady || text == null || text.trim().isEmpty()) {
                return false;
            }
            tts.stop();
            tts.setLanguage(hasCjk(text) ? Locale.CHINESE : Locale.ENGLISH);
            List<String> chunks = splitForTts(text);
            for (int i = 0; i < chunks.size(); i += 1) {
                String utteranceId = i == chunks.size() - 1 ? "read-aloud-last" : "read-aloud-" + i;
                tts.speak(chunks.get(i), TextToSpeech.QUEUE_ADD, null, utteranceId);
            }
            return true;
        }

        /** 停止系统 TTS 朗读。 */
        @android.webkit.JavascriptInterface
        public void stopSpeak() {
            if (tts != null) {
                tts.stop();
            }
        }

        /** 最近一次崩溃信息（Java 崩溃或 WebView 渲染进程崩溃），设置页「关于」展示。 */
        @android.webkit.JavascriptInterface
        public String getLastCrashLog() {
            return readCrashLog();
        }
    }
}
