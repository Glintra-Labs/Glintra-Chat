import { useCallback, useEffect, useRef, useState } from 'react'
import type { TranslationMessage } from '../../i18n/index.js'
import { transcribe } from '../../services/api/speech.js'
import { startRecording, type Recording } from '../../services/speech/recorder.js'
import { useSettings } from '../../services/settings.js'
import { showToast } from '../base/toastState.js'

/**
 * 语音输入状态机：
 * - idle：普通输入模式；
 * - armed：语音模式（点击麦克风切换进入），按住说话、松开转写并回调发送；
 * - recording：按住录音中；
 * - transcribing：转写中。
 * 录满 120 秒自动结束（等同松开）。
 */
export type VoiceInputStatus = 'idle' | 'armed' | 'recording' | 'transcribing'

/** 录音依赖 getUserMedia，只在安全上下文可用（HTTPS、localhost、file://）。 */
const AVAILABLE = typeof window === 'undefined' || window.isSecureContext

/** 上滑取消的判定阈值（px）：按住后向上滑动超过该距离进入取消态，松开即取消。 */
export const CANCEL_SLIDE_DISTANCE = 64

export const shouldCancelHold = (startY: number, currentY: number): boolean =>
  startY - currentY > CANCEL_SLIDE_DISTANCE

const describeRecordingError = (error: unknown): TranslationMessage => {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return { key: 'voiceInputPermissionDenied' }
    }
    if (error.name === 'NotFoundError') {
      return { key: 'voiceInputNoDevice' }
    }
  }
  return { key: 'voiceInputFailed' }
}

/**
 * 语音输入：点击麦克风进入语音模式（armed），按住录音、松开转写并回调
 * `onText`（调用方用回调直接发送消息）。转写中再点麦克风取消。
 */
export const useVoiceInput = (onText: (text: string) => void) => {
  const [status, setStatus] = useState<VoiceInputStatus>('idle')
  /** 本次录音已录秒数，只在录音中递增 */
  const [seconds, setSeconds] = useState(0)
  const recordingRef = useRef<Recording | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const operationRef = useRef(0)
  const onTextRef = useRef(onText)
  onTextRef.current = onText

  const cancelOperation = useCallback(() => {
    operationRef.current++
    recordingRef.current?.cancel()
    recordingRef.current = null
    controllerRef.current?.abort()
    controllerRef.current = null
  }, [])

  /** 彻底退出：回到普通输入模式。 */
  const cancel = useCallback(() => {
    cancelOperation()
    setStatus('idle')
  }, [cancelOperation])

  /** 退出语音模式（保留 idle），录音取消。 */
  const disarm = useCallback(() => {
    cancelOperation()
    setStatus('idle')
  }, [cancelOperation])

  const finish = useCallback(async () => {
    const recording = recordingRef.current
    if (!recording) {
      // 仍在等待麦克风授权时也允许取消；迟到的录音对象会立即释放。
      cancel()
      return
    }
    const operation = operationRef.current
    recordingRef.current = null
    let controller: AbortController | null = null
    try {
      let audio: Blob | null
      try {
        audio = await recording.stop()
      } finally {
        recording.cancel()
      }
      if (operationRef.current !== operation || !audio) {
        return
      }
      controller = new AbortController()
      controllerRef.current = controller
      setStatus('transcribing')
      const text = await transcribe(useSettings.getState().apiKey ?? '', audio, controller.signal)
      if (controller.signal.aborted || operationRef.current !== operation) {
        return
      }
      if (text.trim()) {
        onTextRef.current(text.trim())
      } else {
        showToast({ key: 'voiceInputEmpty' })
      }
    } catch {
      if (operationRef.current === operation && !controller?.signal.aborted) {
        showToast({ key: 'voiceInputFailed' })
      }
    } finally {
      if (operationRef.current === operation) {
        controllerRef.current = null
        setStatus('armed')
      }
    }
  }, [cancel])

  /** 开始录音（armed → recording），由「按住说话」触发。 */
  const startHold = useCallback(async () => {
    if (!AVAILABLE || status !== 'armed') {
      return
    }
    const operation = ++operationRef.current
    setStatus('recording')
    try {
      const recording = await startRecording(() => {
        if (operationRef.current === operation) {
          showToast({ key: 'voiceInputLimitReached' })
          void finish()
        }
      })
      if (operationRef.current !== operation) {
        recording.cancel()
        return
      }
      recordingRef.current = recording
    } catch (error) {
      if (operationRef.current === operation) {
        setStatus('armed')
        showToast(describeRecordingError(error))
      }
    }
  }, [status, finish])

  /** 松开：结束录音并转写发送（recording → transcribing → armed）。 */
  const stopHold = useCallback(() => {
    if (status === 'recording') {
      void finish()
    }
  }, [status, finish])

  /** 按住中途取消（手指滑出 / 系统打断）：丢弃本次录音，回到语音模式。 */
  const cancelHold = useCallback(() => {
    cancelOperation()
    setStatus('armed')
  }, [cancelOperation])

  /** 点击麦克风：idle ↔ armed 切换；录音/转写中点击 = 取消本次。 */
  const toggle = useCallback(() => {
    if (!AVAILABLE) {
      return
    }
    if (status === 'idle') {
      setStatus('armed')
      return
    }
    if (status === 'armed') {
      disarm()
      return
    }
    cancel()
  }, [status, disarm, cancel])

  useEffect(() => {
    if (status !== 'recording') {
      return
    }
    const startedAt = Date.now()
    setSeconds(0)
    // 半秒刷新一次，让显示的秒数与实际录音时长保持一致
    const timer = setInterval(() => {
      setSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 500)
    return () => clearInterval(timer)
  }, [status])

  useEffect(() => cancelOperation, [cancelOperation])

  /** 当前录音的频谱分析节点，未录音时为 null */
  const getAnalyser = useCallback(() => recordingRef.current?.analyser ?? null, [])

  return {
    status,
    seconds,
    getAnalyser,
    toggle,
    startHold,
    stopHold,
    cancelHold,
    disarm,
    cancel,
    available: AVAILABLE,
  }
}
