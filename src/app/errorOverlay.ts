/**
 * 全局错误兜底：React 渲染崩溃或未捕获异常时页面会整个空白。
 * 这里把错误信息直接画到页面上（自用 App，便于截屏反馈），避免只能看到白屏。
 */
const OVERLAY_ID = 'dsh-error-overlay'

const show = (title: string, detail: string) => {
  let box = document.getElementById(OVERLAY_ID)
  if (!box) {
    box = document.createElement('pre')
    box.id = OVERLAY_ID
    box.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483647',
      'margin:0',
      'padding:16px',
      'overflow:auto',
      'background:#fff',
      'color:#c00',
      'font:12px/1.6 monospace',
      'white-space:pre-wrap',
      'word-break:break-word',
    ].join(';')
    document.body.appendChild(box)
  }
  box.textContent = `${title}\n\n${detail}`
}

export const installErrorOverlay = () => {
  window.addEventListener('error', (event) => {
    const error = event.error as Error | undefined
    show(
      '应用发生错误',
      [event.message, `${event.filename}:${event.lineno}:${event.colno}`, error?.stack ?? '']
        .filter(Boolean)
        .join('\n')
    )
  })
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as unknown
    show(
      '未处理的 Promise 错误',
      reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)
    )
  })
}
