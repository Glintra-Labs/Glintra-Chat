import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { useBackHandler } from '../../services/nativeBridge.js'
import { IconCloseOutline16 } from '../base/icons.js'
import { IconButton } from '../base/IconButton.js'
import { closeFilePreview, useFilePreview } from './previewState.js'
import styles from './FilePreview.module.css'

/**
 * 全屏图片/文件预览层：应用内显示（不用 target="_blank" 新页面），
 * 点关闭按钮 / 点空白 / 按 Android 返回键都能退出。
 */
export const FilePreview = () => {
  const t = useTranslate()
  const open = useFilePreview((state) => state.open)
  const title = useFilePreview((state) => state.title)
  const content = useFilePreview((state) => state.content)

  useBackHandler(open, closeFilePreview)

  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeFilePreview()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  if (!open) {
    return null
  }
  return createPortal(
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          closeFilePreview()
        }
      }}
    >
      <div className={styles.header}>
        <div className={styles.title}>{title}</div>
        <IconButton
          icon={<IconCloseOutline16 />}
          aria-label={t('close')}
          onClick={closeFilePreview}
        />
      </div>
      <div className={styles.body}>{content}</div>
    </div>,
    document.body
  )
}
