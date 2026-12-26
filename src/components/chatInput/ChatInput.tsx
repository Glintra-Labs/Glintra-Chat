import clsx from 'clsx'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  IconCameraOutline16,
  IconGlobeLanguageOutline14,
  IconImageOutline16,
  IconPaperclipOutline16,
  IconSendOutline16,
  IconStopFill16,
  IconThinkOutline14,
} from '../base/icons.js'
import { setSearch, setThinking, useSettings } from '../../services/settings.js'
import { useIsMobile } from '../../app/viewport.js'
import {
  sendMessage,
  sendVoiceMessage,
  stopReply,
  useChatStore,
} from '../../services/chat/store.js'
import {
  addDraftFiles,
  clearSentDraft,
  EMPTY_DRAFT,
  getDraft,
  prepareDraftMessage,
  removeDraftAttachment,
  retryDraftAttachment,
  setDraftText,
  useDrafts,
} from '../../services/chat/drafts.js'
import { stopReadAloud } from '../../services/speech/readAloud.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { Tooltip } from '../base/Tooltip.js'
import { ensureApiKey } from '../settings/settingsDialogState.js'
import { DragMask, useFileDrop } from './DragMask.js'
import { showToast } from '../base/toastState.js'
import { ACCEPT, resolveMimeType, useUploads } from '../../services/attachments.js'
import { DraftAttachments } from './DraftAttachments.js'
import { useVoiceInput, shouldCancelHold } from './useVoiceInput.js'
import { VoiceButton } from './VoiceButton.js'
import { Spectrum } from './Spectrum.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './ChatInput.module.css'

/** 输入框：自适应高度的文本框 + 文件 + 深度思考与智能搜索开关 + 语音输入 + 发送 / 停止 */
export const ChatInput = memo(function ChatInput({ sessionId }: { sessionId: string | null }) {
  // 切换目标时释放录音、转写和 DOM 状态；文字与附件由草稿服务保留。
  return <Input key={sessionId === null ? 'new' : `session:${sessionId}`} sessionId={sessionId} />
})

const Input = ({ sessionId }: { sessionId: string | null }) => {
  const t = useTranslate()
  const draft = useDrafts((state) => state.drafts.get(sessionId) ?? EMPTY_DRAFT)
  const { text, attachments } = draft
  const setText = (value: string) => setDraftText(sessionId, value)
  const draftReady = useUploads((state) => prepareDraftMessage(draft, state.tasks) !== null)
  const streaming = useChatStore(
    (state) => sessionId !== null && Object.hasOwn(state.streaming, sessionId)
  )
  const thinking = useSettings((state) => state.thinking)
  const importingHistory = useChatStore((state) => state.importingHistory)
  const isMobile = useIsMobile()
  const search = useSettings((state) => state.search)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const togglesRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const toggles = togglesRef.current
    if (!toggles) {
      return
    }

    const updateLabels = () => {
      toggles.classList.remove(styles.collapsedToggles)
      toggles.classList.toggle(styles.collapsedToggles, toggles.scrollWidth > toggles.clientWidth)
    }

    updateLabels()
    const observer = new ResizeObserver(updateLabels)
    observer.observe(toggles)
    return () => observer.disconnect()
  }, [t])

  const acceptFiles = (files: File[]) => {
    if (files.length === 0 || useChatStore.getState().importingHistory || !ensureApiKey()) {
      return
    }
    const error = addDraftFiles(sessionId, files, useSettings.getState().apiKey ?? '')
    if (error) {
      showToast(error)
    }
  }
  const retryFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory && ensureApiKey()) {
        retryDraftAttachment(sessionId, id, useSettings.getState().apiKey ?? '')
      }
    },
    [sessionId]
  )
  const removeFile = useCallback(
    (id: string) => {
      if (!useChatStore.getState().importingHistory) {
        removeDraftAttachment(sessionId, id)
      }
    },
    [sessionId]
  )
  const dragging = useFileDrop(acceptFiles)

  /**
   * 语音模式：转写完成后直接发送消息。
   * 若草稿里有已上传成功的附件（图片/文件），一并带上发送；附件未就绪时提示，不静默丢附件。
   * 注意：不能用 prepareDraftMessage 判断「语音是否有可发内容」——没有草稿文字时它返回 null，
   * 会让纯语音发送被误判成「附件未就绪」。
   */
  const voice = useVoiceInput((transcript) => {
    if (!ensureApiKey()) {
      return
    }
    const uploadState = useUploads.getState().tasks
    const draftAttachments = getDraft(sessionId).attachments
    // 校验草稿里的附件是否都上传成功（与文字无关）
    const readyFiles = draftAttachments.every((attachment) => {
      const task = uploadState[attachment.id]
      return task?.status === 'done' && Boolean(task.serverId)
    })
    if (!readyFiles) {
      showToast({ key: 'voiceAttachmentNotReady' })
      return
    }
    const files = draftAttachments.map((attachment) => {
      const task = uploadState[attachment.id]
      return {
        id: attachment.id,
        serverId: task?.status === 'done' ? task.serverId : '',
        name: attachment.file.name,
        size: attachment.file.size,
        isImage: attachment.isImage,
        mimeType: resolveMimeType(attachment.file),
        blob: attachment.file,
      }
    })
    if (sendVoiceMessage(sessionId, transcript, files)) {
      // 附件随消息发送成功后清空草稿，避免附件残留在输入框
      clearSentDraft(sessionId)
      stopReadAloud()
    }
  })

  // 欢迎页导入后会话 ID 不变，不能依赖卸载取消语音；订阅开始事件也覆盖快速完成的导入。
  const cancelVoice = voice.cancel
  useEffect(
    () =>
      useChatStore.subscribe((state, previous) => {
        if (state.importingHistory && !previous.importingHistory) {
          cancelVoice()
        }
      }),
    [cancelVoice]
  )

  // 语音模式：armed = 等待按住说话；recording = 按住中；transcribing = 转写中
  const armed = voice.status === 'armed'
  const recording = voice.status === 'recording'
  const transcribing = voice.status === 'transcribing'
  const voiceMode = armed || recording || transcribing
  /** 上滑取消：记录按下位置与是否进入取消态 */
  const [cancelling, setCancelling] = useState(false)
  const holdStartYRef = useRef(0)

  // 排队、上传中或上传失败的附件都留在输入框，全部上传成功后才能发送
  const canSend = !importingHistory && !streaming && voice.status === 'idle' && draftReady

  const send = () => {
    if (
      useChatStore.getState().importingHistory ||
      voice.status !== 'idle' ||
      !prepareDraftMessage(getDraft(sessionId), useUploads.getState().tasks)
    ) {
      return
    }
    // 文本与上传完成态由提交动作读取最新快照，不使用上一次渲染的草稿。
    if (!ensureApiKey() || !sendMessage(sessionId)) {
      return
    }
    stopReadAloud()
    if (isMobile) {
      textareaRef.current?.blur()
    } else {
      textareaRef.current?.focus()
    }
  }

  return (
    <div
      className={clsx(styles.wrapper, sessionId === null ? styles.home : styles.session)}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          textareaRef.current?.focus({ preventScroll: true })
        }
      }}
    >
      <DraftAttachments items={attachments} onRetry={retryFile} onRemove={removeFile} />
      <div className={styles.textareaWrapper}>
        {voiceMode ? (
          <>
            {/* 语音模式：按住说话，松开发送；上滑取消。
                录音中的频谱作为按钮背景层（不覆盖文字、不与提示重叠）。 */}
            <button
              type="button"
              className={clsx(
                styles.holdToTalk,
                recording && styles.holding,
                recording && cancelling && styles.cancelling
              )}
              disabled={transcribing || importingHistory}
              onPointerDown={(event) => {
                event.preventDefault()
                holdStartYRef.current = event.clientY
                setCancelling(false)
                if (!transcribing && !importingHistory) {
                  void voice.startHold()
                }
              }}
              onPointerMove={(event) => {
                if (!recording) {
                  return
                }
                // 上滑超过阈值 = 准备取消（松开即取消）
                setCancelling(shouldCancelHold(holdStartYRef.current, event.clientY))
              }}
              onPointerUp={(event) => {
                // 用当前坐标重新判定是否处于取消区，避免 pointermove 的 setState 尚未渲染
                // 时 pointerup 读到旧闭包值（快速上滑又滑回的场景）。
                const inCancelZone = shouldCancelHold(holdStartYRef.current, event.clientY)
                if (recording && (cancelling || inCancelZone)) {
                  voice.cancelHold()
                } else {
                  voice.stopHold()
                }
                setCancelling(false)
              }}
              onPointerCancel={() => {
                voice.cancelHold()
                setCancelling(false)
              }}
              onContextMenu={(event) => event.preventDefault()}
            >
              {recording ? (
                <span className={styles.holdSpectrum} aria-hidden>
                  <Spectrum getAnalyser={voice.getAnalyser} />
                </span>
              ) : null}
              <span className={styles.holdLabel}>
                {transcribing
                  ? t('voiceTranscribing')
                  : recording
                    ? cancelling
                      ? t('voiceReleaseToCancel')
                      : `${t('voiceReleaseToSend')} ${voice.seconds}s`
                    : t('voiceHoldToTalk')}
              </span>
            </button>
            <div className={styles.voiceModeHint}>{t('voiceModeHint')}</div>
          </>
        ) : (
          <textarea
            ref={textareaRef}
            className={clsx(styles.textarea, recording && isMobile && styles.textareaHidden)}
            placeholder={t('chatInputPlaceholderChat')}
            rows={2}
            // 移动端不自动聚焦，避免一打开就弹出键盘
            autoFocus={!isMobile}
            disabled={importingHistory}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onMouseDown={(event) => {
              // 首次点击时手动聚焦，避免 Safari 把整个页面滚到输入框位置。
              if (
                isMobile &&
                event.button === 0 &&
                document.activeElement !== event.currentTarget
              ) {
                event.preventDefault()
                event.currentTarget.focus({ preventScroll: true })
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                send()
              }
            }}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files)
              if (files.length > 0) {
                event.preventDefault()
                acceptFiles(files)
              }
            }}
          />
        )}
        {!voiceMode ? (
          <div className={styles.mirror} aria-hidden>
            {`${text}\n`}
          </div>
        ) : null}
      </div>
      <div className={styles.functionRow}>
        {/* 深度思考 / 智能搜索开关，tooltip 在按钮上方 */}
        <div ref={togglesRef} className={styles.toggles}>
          <Tooltip content={t('deactivatedThinkTooltip')}>
            <button
              type="button"
              className={clsx(styles.toggle, thinking && styles.selected)}
              aria-label={t('thinkingSwitch')}
              aria-pressed={thinking}
              onClick={() => setThinking(!thinking)}
            >
              <IconThinkOutline14 />
              <span className={styles.toggleLabel}>{t('thinkingSwitch')}</span>
            </button>
          </Tooltip>
          <Tooltip content={t('deactivatedSearchTooltip')}>
            <button
              type="button"
              className={clsx(styles.toggle, search && styles.selected)}
              aria-label={t('search')}
              aria-pressed={search}
              onClick={() => setSearch(!search)}
            >
              <IconGlobeLanguageOutline14 />
              <span className={styles.toggleLabel}>{t('search')}</span>
            </button>
          </Tooltip>
        </div>
        <div className={styles.right}>
          <VoiceButton
            status={voice.status}
            disabled={!voice.available}
            seconds={voice.seconds}
            onClick={() => {
              if (
                voice.status !== 'idle' ||
                (!useChatStore.getState().importingHistory && ensureApiKey())
              ) {
                void voice.toggle()
              }
            }}
          />
          <Menu
            options={[
              {
                key: 'photo',
                label: t('uploadPhoto'),
                icon: <IconCameraOutline16 />,
                onSelect: () => ensureApiKey() && photoInputRef.current?.click(),
              },
              {
                key: 'image',
                label: t('uploadImage'),
                icon: <IconImageOutline16 />,
                onSelect: () => ensureApiKey() && imageInputRef.current?.click(),
              },
              {
                key: 'file',
                label: t('uploadFile'),
                icon: <IconPaperclipOutline16 />,
                onSelect: () => ensureApiKey() && fileInputRef.current?.click(),
              },
            ]}
          >
            {({ toggle }) => (
              <IconButton
                size="m"
                tone="primary"
                aria-label={t('uploadFile')}
                icon={<IconPaperclipOutline16 />}
                disabled={importingHistory}
                onClick={() => ensureApiKey() && toggle()}
              />
            )}
          </Menu>
          {/* 拍照：capture 让 Android 外壳启动系统相机（无需 CAMERA 权限） */}
          <input
            ref={photoInputRef}
            type="file"
            hidden
            accept="image/*"
            capture="environment"
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          {/* 相册：从图库多选图片 */}
          <input
            ref={imageInputRef}
            type="file"
            multiple
            hidden
            accept="image/*"
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            hidden
            accept={ACCEPT}
            onChange={(event) => {
              acceptFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          {streaming && sessionId ? (
            <button
              type="button"
              className={styles.sendButton}
              aria-label={t('chatInputStopButtonTooltip')}
              onClick={() => {
                stopReadAloud()
                stopReply(sessionId)
              }}
            >
              <IconStopFill16 />
            </button>
          ) : (
            <button
              type="button"
              className={clsx(styles.sendButton, !canSend && styles.disabled)}
              aria-label={t('send')}
              aria-disabled={!canSend}
              onClick={send}
            >
              <IconSendOutline16 />
            </button>
          )}
        </div>
      </div>
      {dragging ? <DragMask /> : null}
    </div>
  )
}
