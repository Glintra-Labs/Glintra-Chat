import { useEffect, type HTMLAttributes, type MutableRefObject, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useIsCoarse } from '../../app/viewport.js'
import { useAnchoredPosition, useDelayedOpen, useDismiss } from '../base/anchored.js'
import styles from './HoverCard.module.css'

const ENTER_DELAY = 300
const LEAVE_DELAY = 100
const GAP = 6

export type HoverCardTrigger = (props: {
  domRef: MutableRefObject<HTMLSpanElement | null>
  domProps: Omit<HTMLAttributes<HTMLSpanElement>, 'children' | 'className' | 'style'> | undefined
}) => ReactNode

/**
 * 悬停 300ms 后在触发元素下方显示卡片（放不下则上方），鼠标可移入卡片。
 * 粗指针设备没有悬停：点击触发元素时在捕获阶段切换卡片（引用角标自身的点击逻辑
 * 照常执行，互不干扰），点外部或按 Esc 关闭。
 */
export const HoverCard = ({
  renderTrigger,
  children,
}: {
  renderTrigger: HoverCardTrigger
  children: ReactNode
}) => {
  const coarse = useIsCoarse()
  const { open, setOpen, schedule, cancel } = useDelayedOpen()
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    { align: 'center', offset: GAP }
  )

  useEffect(() => () => cancel(), [cancel])

  // 粗指针设备：点击触发元素与卡片之外、或按 Esc 时关闭。
  useDismiss(open && coarse, [anchorRef, floatingRef], () => setOpen(false))

  return (
    <>
      {renderTrigger({
        domRef: anchorRef,
        domProps: {
          onMouseEnter: coarse ? undefined : () => schedule(true, ENTER_DELAY),
          onMouseLeave: coarse ? undefined : () => schedule(false, LEAVE_DELAY),
          onClickCapture: coarse ? () => setOpen((value) => !value) : undefined,
        },
      })}
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.card}
              style={position ?? { top: 0, left: 0, visibility: 'hidden' }}
              onMouseEnter={cancel}
              onMouseLeave={() => schedule(false, LEAVE_DELAY)}
            >
              {children}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
