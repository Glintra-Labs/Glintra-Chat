import clsx from 'clsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { IconPanelLeftOutline16, IconSettingsOutline16, NewChatIcon } from '../base/icons.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { useBackHandler } from '../../services/nativeBridge.js'
import { groupSessions } from '../../services/chat/sessionGroups.js'
import { newChat, removeSession, removeSessions, useChatStore } from '../../services/chat/store.js'
import type { SessionSummary } from '../../services/chat/types.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import { SessionItem } from './SessionItem.js'
import styles from './Sider.module.css'

/** 展开的侧边栏：名称与收起按钮、开启新对话、按时间分组的会话列表、底部设置；移动端放在抽屉里，收起按钮关闭抽屉 */
export const Sider = ({ mobile = false }: { mobile?: boolean }) => {
  const t = useTranslate()
  const sessions = useChatStore((state) => state.sessions)
  const activeId = useChatStore((state) => state.activeId)
  const [now, setNow] = useState(Date.now)
  const groups = useMemo(() => groupSessions(sessions, now, t), [sessions, now, t])
  /**
   * 侧栏渐进渲染：会话很多（如导入 880 个）时一次性渲染会卡顿，
   * 先渲染前 sidebarLimit 个，滚动接近底部时再加载下一批。
   */
  const SIDER_PAGE = 80
  const [sidebarLimit, setSidebarLimit] = useState(SIDER_PAGE)
  const listRef = useRef<HTMLDivElement>(null)
  /**
   * 侧栏渐进渲染（按组截断）：会话很多时先渲染前 sidebarLimit 个，
   * 滚动接近底部时再加载下一批，避免一次渲染数百上千个会话项导致卡顿。
   */
  const visibleGroups = useMemo(() => {
    let remain = sidebarLimit
    const result: typeof groups = []
    for (const group of groups) {
      if (remain <= 0) {
        break
      }
      const sessions = group.sessions.slice(0, remain)
      remain -= sessions.length
      result.push({ ...group, sessions })
    }
    return result
  }, [groups, sidebarLimit])
  const [deleting, setDeleting] = useState<SessionSummary | null>(null)
  const [deletePending, setDeletePending] = useState(false)
  /** 多选模式：选中进入后可勾选会话并批量删除 */
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [batchDelete, setBatchDelete] = useState(false)
  const [batchDeletePending, setBatchDeletePending] = useState(false)

  const exitSelecting = () => {
    setSelecting(false)
    setSelectedIds(new Set())
    setBatchDelete(false)
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const allSelected = sessions.length > 0 && selectedIds.size === sessions.length
  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(sessions.map((session) => session.id)))
  }

  // 多选模式打开时用返回键退出（优先于抽屉关闭）
  useBackHandler(selecting, exitSelecting)

  useEffect(() => {
    if (!selecting) {
      return
    }
    // 会话列表变化（如删除后）时清理已不存在的选中项
    setSelectedIds((previous) => {
      const next = new Set(
        [...previous].filter((id) => sessions.some((session) => session.id === id))
      )
      return next.size === previous.size ? previous : next
    })
    if (sessions.length === 0) {
      exitSelecting()
    }
  }, [sessions, selecting])

  useEffect(() => {
    // 侧栏滚动接近底部时加载下一批会话
    const list = listRef.current
    if (!list) {
      return
    }
    const onScroll = () => {
      if (list.scrollHeight - list.scrollTop - list.clientHeight < 300) {
        setSidebarLimit((limit) => {
          const total = sessions.length
          return limit < total ? Math.min(total, limit + 80) : limit
        })
      }
    }
    list.addEventListener('scroll', onScroll, { passive: true })
    return () => list.removeEventListener('scroll', onScroll)
  }, [sessions.length])

  useEffect(() => {
    // 会话数量变化时保证当前已渲染数量不超过总数
    setSidebarLimit((limit) => Math.min(limit, Math.max(80, sessions.length)))
  }, [sessions.length])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const time = Date.now()
      setNow(time)
      const midnight = new Date(time).setHours(24, 0, 0, 0)
      timer = setTimeout(refresh, midnight - time)
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    refresh()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', refresh)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  return (
    <div className={clsx(styles.sider, mobile && styles.mobile)}>
      <div className={styles.top}>
        {selecting ? (
          <>
            <div className={styles.selectTitle}>
              {t('sessionSelectCount', { count: selectedIds.size })}
            </div>
            <button type="button" className={styles.selectDone} onClick={exitSelecting}>
              {t('sessionSelectDone')}
            </button>
          </>
        ) : (
          <>
            <div className={styles.appName}>{t('appName')}</div>
            <IconButton
              size="m"
              icon={<IconPanelLeftOutline16 />}
              tooltip={t('collapseSiderbarButton')}
              tooltipPlacement="bottom"
              onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
            />
          </>
        )}
      </div>
      {selecting ? (
        <div className={styles.selectBar}>
          <button
            type="button"
            className={styles.selectAll}
            onClick={toggleSelectAll}
            aria-pressed={allSelected}
          >
            {allSelected ? t('sessionSelectNone') : t('sessionSelectAll')}
          </button>
          {selectedIds.size > 0 ? (
            <span className={styles.selectBatchActions}>
              <button
                type="button"
                className={styles.selectDanger}
                onClick={() => setBatchDelete(true)}
              >
                {t('delete')}（{selectedIds.size}）
              </button>
            </span>
          ) : null}
        </div>
      ) : (
        <button
          type="button"
          className={styles.newChat}
          onClick={() => {
            newChat()
            closeMobileSider()
          }}
        >
          <span className={styles.newChatIcon}>
            <NewChatIcon />
          </span>
          {t('newChat')}
        </button>
      )}
      <div className={styles.listWrap}>
        <div className={styles.list} ref={listRef}>
          {visibleGroups.map((group) => (
            <div key={group.key} className={styles.section}>
              <div className={styles.sectionHeader}>{group.label}</div>
              {group.sessions.map((session) => (
                <SessionItem
                  key={session.id}
                  session={session}
                  active={session.id === activeId}
                  onDelete={() => setDeleting(session)}
                  onMultiSelect={() => {
                    setSelecting(true)
                    setSelectedIds(new Set())
                  }}
                  selecting={selecting}
                  selected={selectedIds.has(session.id)}
                  onToggleSelect={() => toggleSelect(session.id)}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className={styles.bottom}>
        <button type="button" className={styles.settings} onClick={() => openSettings('general')}>
          <span className={styles.settingsIcon}>
            <IconSettingsOutline16 />
          </span>
          <span className={styles.settingsLabel}>{t('settings')}</span>
        </button>
      </div>
      {deleting ? (
        <Modal
          title={t('deleteSessionModalContentTitle')}
          onClose={() => {
            if (!deletePending) {
              setDeleting(null)
            }
          }}
          footer={
            <>
              <Button variant="outlined" disabled={deletePending} onClick={() => setDeleting(null)}>
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={deletePending}
                onClick={async () => {
                  setDeletePending(true)
                  try {
                    if (await removeSession(deleting.id)) {
                      setDeleting(null)
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setDeletePending(false)
                  }
                }}
              >
                {t('delete')}
              </Button>
            </>
          }
        >
          {t('deleteSessionWithFilesDescription')}
        </Modal>
      ) : null}
      {batchDelete ? (
        <Modal
          title={t('deleteSessionModalContentTitle')}
          onClose={() => {
            if (!batchDeletePending) {
              setBatchDelete(false)
            }
          }}
          footer={
            <>
              <Button
                variant="outlined"
                disabled={batchDeletePending}
                onClick={() => setBatchDelete(false)}
              >
                {t('cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={batchDeletePending}
                onClick={async () => {
                  setBatchDeletePending(true)
                  try {
                    const ids = [...selectedIds]
                    const removed = await removeSessions(ids)
                    if (removed.length === ids.length) {
                      exitSelecting()
                    } else {
                      showToast({ key: 'sessionDeleteFailed', type: 'error' })
                    }
                  } finally {
                    setBatchDeletePending(false)
                  }
                }}
              >
                {t('delete')}（{selectedIds.size}）
              </Button>
            </>
          }
        >
          {t('sessionBatchDeleteDescription', { count: selectedIds.size })}
        </Modal>
      ) : null}
    </div>
  )
}

/** 移动端抽屉：浮在页面上方，点空白区域关闭；Android 返回键同样关闭。滑入/滑出动画。 */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  // 关闭动画期间保持挂载，动画结束后再卸载；打开时先挂载（隐藏态）再滑入。
  const [mounted, setMounted] = useState(open)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (open) {
      setMounted(true)
    }
  }, [open])
  useLayoutEffect(() => {
    if (!mounted) {
      return
    }
    const raf = requestAnimationFrame(() => setVisible(open))
    return () => cancelAnimationFrame(raf)
  }, [open, mounted])
  const onTransitionEnd = (event: React.TransitionEvent) => {
    if (!open && event.propertyName === 'transform') {
      setMounted(false)
    }
  }
  // Android 返回键：打开期间注册关闭动作（动画期间也保持注册）
  useBackHandler(open, closeMobileSider)
  if (!mounted) {
    return null
  }
  return (
    <>
      <div
        className={clsx(styles.drawerMask, !visible && styles.drawerMaskHidden)}
        onClick={closeMobileSider}
      />
      <div
        className={clsx(styles.drawer, !visible && styles.drawerHidden)}
        onTransitionEnd={onTransitionEnd}
      >
        <Sider mobile />
      </div>
    </>
  )
}
