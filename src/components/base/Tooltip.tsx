import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useIsCoarse, useIsMobile } from '../../app/viewport.js'
import { useAnchoredPosition, useDelayedOpen, useDismiss } from './anchored.js'
import styles from './Tooltip.module.css'

export type TooltipPlacement = 'top' | 'bottom'

const ENTER_DELAY = 100

/**
 * 桌面：悬停 100ms 后出现，离开立即消失。
 * 粗指针设备（手机/平板）：没有悬停，改为点击开关显示，点外部、按 Esc 或滚动关闭；
 * 此时不再响应 mouseenter，避免触屏兼容鼠标事件的闪烁。
 * 触发元素外包一层 display: contents，不影响布局。
 */
export const Tooltip = ({
  content,
  placement = 'top',
  children,
}: {
  content: ReactNode
  placement?: TooltipPlacement
  children: ReactNode
}) => {
  const isMobile = useIsMobile()
  const coarse = useIsCoarse()
  const { open, setOpen, schedule, cancel } = useDelayedOpen()
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    { side: placement, align: 'center', measureFirstChild: true, measureKey: content }
  )
  const hasContent = Boolean(content)

  useEffect(() => () => cancel(), [cancel])

  // 滚动时收起提示。
  useEffect(() => {
    if (!open) {
      return
    }
    const onScroll = () => setOpen(false)
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [open, setOpen])

  // 粗指针设备：点击触发元素与浮层之外、或按 Esc 时关闭。
  useDismiss(open && coarse, [anchorRef, floatingRef], () => setOpen(false))

  const visible = open && (coarse || !isMobile) && hasContent

  return (
    <>
      <span
        ref={anchorRef}
        className={styles.trigger}
        onMouseEnter={coarse ? undefined : () => schedule(true, ENTER_DELAY)}
        onMouseLeave={coarse ? undefined : () => schedule(false, 0)}
        onClick={coarse && hasContent ? () => setOpen(!open) : undefined}
      >
        {children}
      </span>
      {visible
        ? createPortal(
            <div
              ref={floatingRef}
              role="tooltip"
              className={styles.tooltip}
              style={position ?? { top: 0, left: 0, visibility: 'hidden' }}
            >
              {content}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
