/**
 * Android WebView 的 JS 桥（坑 #4：导出不能用 <a download> + blob）。
 * - 桥存在：导出走 AndroidBridge.downloadFile → Java → MediaStore 写入「下载」目录；
 * - 桥不存在（浏览器调试）：退回 <a download>。
 * 桥由 /android 外壳的 MainActivity 注入，方法签名见 BUILD.md。
 */
import { useEffect, useRef } from 'react'
export type AndroidBridge = {
  /** 把 base64 内容写入系统下载目录，返回是否成功。 */
  downloadFile(base64: string, fileName: string, mimeType: string): boolean
  /** 返回 versionName，用于设置页「关于」。 */
  getAppVersion(): string
  /** 系统 WebView 包的版本名（仅展示，不用于判断内核能力）。 */
  getWebViewVersionString?(): string
  /** 系统自带 TTS 朗读文本，返回是否已开始（引擎未就绪返回 false）。 */
  speak?(text: string): boolean
  /** 停止系统 TTS 朗读。 */
  stopSpeak?(): void
  /** 最近一次崩溃信息（Java 崩溃或 WebView 渲染进程崩溃），设置页「关于」展示。 */
  getLastCrashLog?(): string
  /** 选择本地文件并复制到 app cache，返回 {name, cacheUrl} 或 {cancelled:true} 的 JSON。 */
  pickFile(accept: string): string
  /** 页面导航栈深度变化时同步给 Java，返回键逻辑使用。 */
  backDepthChanged(depth: number): void
  /** 页面已处理返回键（Java 不再继续处理）。 */
  backHandled(): void
}

declare global {
  interface Window {
    AndroidBridge?: AndroidBridge
    /** Android 返回键触发；由 Java 侧 evaluateJavascript 调用。 */
    __dshGoBack?: () => void
  }
}

/**
 * 页面导航栈（坑 #5：返回键交给页面导航栈）。
 * 面板/抽屉打开时注册自己的关闭动作，Java 侧按栈深度决定先关面板还是退出 App。
 */
const backHandlers: Array<() => void> = []

const syncBackDepth = () => {
  getAndroidBridge()?.backDepthChanged(backHandlers.length)
}

if (typeof window !== 'undefined') {
  window.__dshGoBack = () => {
    const handler = backHandlers.pop()
    handler?.()
    syncBackDepth()
  }
}

/** 面板打开期间注册返回键处理；关闭时自动注销（浏览器环境无副作用）。 */
export const useBackHandler = (active: boolean, handle: () => void) => {
  const ref = useRef(handle)
  ref.current = handle
  useEffect(() => {
    if (!active) {
      return
    }
    const entry = () => ref.current()
    backHandlers.push(entry)
    syncBackDepth()
    return () => {
      const index = backHandlers.indexOf(entry)
      if (index >= 0) {
        backHandlers.splice(index, 1)
      }
      syncBackDepth()
    }
  }, [active])
}

export const getAndroidBridge = (): AndroidBridge | undefined =>
  typeof window !== 'undefined' ? window.AndroidBridge : undefined

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result === 'string') {
        resolve(result.slice(result.indexOf(',') + 1))
      } else {
        reject(new Error('read failed'))
      }
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/** 导出文件：Android 走 JS 桥写入下载目录，浏览器退回 <a download>。 */
export const exportBlob = async (name: string, blob: Blob): Promise<void> => {
  const bridge = getAndroidBridge()
  if (bridge) {
    const base64 = await blobToBase64(blob)
    const ok = bridge.downloadFile(base64, name, blob.type || 'application/octet-stream')
    if (!ok) {
      throw new Error('AndroidBridge.downloadFile failed')
    }
    return
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
