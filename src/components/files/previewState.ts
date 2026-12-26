import { create } from 'zustand'
import type { ReactNode } from 'react'

/**
 * 应用内图片/文件预览层（替代 WebView 里 target="_blank" 的 blob 新页面）。
 * Android WebView 没有标签页概念，target="_blank" 打开 blob: 后无法返回，
 * 只能退出应用重进；改为应用内全屏预览，带关闭按钮并接入返回键。
 */
type PreviewState = {
  open: boolean
  title: string
  content: ReactNode
}

export const useFilePreview = create<PreviewState>(() => ({
  open: false,
  title: '',
  content: null,
}))

export const openFilePreview = (title: string, content: ReactNode) =>
  useFilePreview.setState({ open: true, title, content })

export const closeFilePreview = () =>
  useFilePreview.setState({ open: false, title: '', content: null })
