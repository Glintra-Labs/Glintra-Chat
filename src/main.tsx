// polyfill 必须先于任何业务模块执行（旧内核缺少 Object.hasOwn / Array.at 会白屏）。
import './polyfills.js'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { installErrorOverlay } from './app/errorOverlay.js'
import { setupTheme } from './app/theme.js'
import { ensureKatex } from './services/markdown/katex.js'
import './app/theme.css'
import './app/global.css'

installErrorOverlay()
ensureKatex()
setupTheme()

createRoot(document.getElementById('root') as HTMLElement).render(<App />)
