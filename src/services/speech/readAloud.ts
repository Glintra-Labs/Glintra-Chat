import { create } from 'zustand'
import type { TranslationMessage } from '../../i18n/index.js'
import { ApiError } from '../api/client.js'
import { classifyApiError } from '../api/errors.js'
import { synthesize, TTS_SAMPLE_RATE } from '../api/speech.js'
import { getAndroidBridge } from '../nativeBridge.js'
import { useSettings } from '../settings.js'

/**
 * 朗读：同一时间只读一条回复。
 * - DeepSeek 音色（stella / tide）：请求 TTS 裸 PCM 流，边收边用 AudioContext 排程播放；
 * - 系统语音（system）：走 Android 系统自带 TTS 引擎（JS 桥），浏览器环境用 Web Speech 兜底。
 * 状态：loading（已请求、未出声）→ playing → 结束回到 idle。
 */
export type ReadAloudStatus = 'idle' | 'loading' | 'playing'

type ReadAloudState = {
  /** 正在朗读的回复 id */
  messageId: string | null
  status: ReadAloudStatus
}

export const useReadAloud = create<ReadAloudState>(() => ({ messageId: null, status: 'idle' }))

/** 首帧前多缓冲一点，减少网络抖动造成的断续 */
const START_DELAY = 0.1

type Playback =
  | { kind: 'remote'; controller: AbortController; context: AudioContext }
  | { kind: 'system' }

let current: Playback | null = null

const finish = (playback: Playback) => {
  if (current !== playback) {
    return
  }
  if (playback.kind === 'remote') {
    void playback.context.close()
  }
  current = null
  useReadAloud.setState({ messageId: null, status: 'idle' })
}

/** 停止当前朗读（发送、停止生成、切换会话等场景调用） */
export const stopReadAloud = () => {
  const playback = current
  if (!playback) {
    return
  }
  if (playback.kind === 'remote') {
    playback.controller.abort()
  } else {
    getAndroidBridge()?.stopSpeak?.()
    if (typeof window !== 'undefined') {
      window.speechSynthesis?.cancel()
    }
  }
  finish(playback)
}

declare global {
  interface Window {
    /** 系统 TTS 读完或出错时由 Android 外壳回调，用于复位朗读按钮 */
    __dshTtsDone?: () => void
  }
}

if (typeof window !== 'undefined') {
  window.__dshTtsDone = () => {
    if (current?.kind === 'system') {
      finish(current)
    }
  }
}

/** 系统语音是否可用：Android 外壳有 TTS 桥，或浏览器支持 Web Speech。 */
const systemVoiceAvailable = (): boolean =>
  Boolean(getAndroidBridge()?.speak) ||
  (typeof window !== 'undefined' && 'speechSynthesis' in window)

const playSystemVoice = (text: string, onDone: () => void, onError: (error: unknown) => void) => {
  const bridge = getAndroidBridge()
  if (bridge?.speak) {
    // Android 外壳：Java TextToSpeech，读完通过 __dshTtsDone 回调
    if (bridge.speak(text)) {
      return
    }
    onError({ key: 'ttsSystemUnavailable' })
    return
  }
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  if (!synth) {
    onError({ key: 'ttsSystemUnavailable' })
    return
  }
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-US'
  utterance.onend = onDone
  utterance.onerror = () => onError({ key: 'ttsSystemUnavailable' })
  synth.cancel()
  synth.speak(utterance)
}

/** 16-bit 小端 PCM 转成 Float32；奇数字节留到下一段 */
const toFloat32 = (bytes: Uint8Array) => {
  const samples = new Float32Array(bytes.length >> 1)
  const view = new DataView(bytes.buffer, bytes.byteOffset, samples.length * 2)
  for (let i = 0; i < samples.length; i++) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000
  }
  return samples
}

export const describeReadAloudError = (error: unknown): TranslationMessage | string => {
  // 系统语音不可用等本地错误直接携带文案 key
  if (typeof error === 'object' && error !== null && 'key' in error) {
    return error as TranslationMessage
  }
  if (error instanceof ApiError && error.kind === 'protocol') {
    return error.message
  }
  // 400 表示这段正文服务端无法合成，与其余失败区分开
  if (error instanceof ApiError && error.status === 400) {
    return { key: 'ttsUnavailable' }
  }
  switch (classifyApiError(error)) {
    case 'unauthorized':
      return { key: 'apiKeyInvalidRetry' }
    case 'insufficientBalance':
      return { key: 'insufficientBalance' }
    case 'rateLimited':
      return { key: 'rateLimited' }
    default:
      return { key: 'ttsFailed' }
  }
}

/**
 * 开始朗读一条回复的正文；同一条正在朗读时调用等于停止。
 * 必须在点击事件中同步调用：AudioContext 需要用户手势才能出声。
 */
export const toggleReadAloud = (
  messageId: string,
  text: string,
  onError: (error: unknown) => void
) => {
  const reading = useReadAloud.getState().messageId
  stopReadAloud()
  if (reading === messageId) {
    return
  }
  // 音色在开始朗读时读取，设置中切换后下一次朗读生效
  const { apiKey, ttsVoice } = useSettings.getState()

  if (ttsVoice === 'system') {
    if (!systemVoiceAvailable()) {
      onError({ key: 'ttsSystemUnavailable' })
      return
    }
    const playback: Playback = { kind: 'system' }
    current = playback
    useReadAloud.setState({ messageId, status: 'playing' })
    playSystemVoice(
      text,
      () => finish(playback),
      (error) => {
        finish(playback)
        onError(error)
      }
    )
    return
  }

  const controller = new AbortController()
  const context = new AudioContext({ sampleRate: TTS_SAMPLE_RATE })
  const playback: Playback = { kind: 'remote', controller, context }
  current = playback
  useReadAloud.setState({ messageId, status: 'loading' })

  void (async () => {
    let nextTime = 0
    let lastSource: AudioBufferSourceNode | null = null
    let rest = new Uint8Array(0)
    try {
      const stream = await synthesize(apiKey ?? '', text, ttsVoice, controller.signal)
      const reader = stream.getReader()
      controller.signal.addEventListener('abort', () => void reader.cancel().catch(() => {}))
      for (;;) {
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        const bytes = new Uint8Array(rest.length + value.length)
        bytes.set(rest)
        bytes.set(value, rest.length)
        const samples = toFloat32(bytes)
        rest = bytes.slice(samples.length * 2)
        if (samples.length === 0) {
          continue
        }
        const buffer = context.createBuffer(1, samples.length, TTS_SAMPLE_RATE)
        buffer.copyToChannel(samples, 0)
        const source = context.createBufferSource()
        source.buffer = buffer
        source.connect(context.destination)
        // 网络慢于播放时从当前时间续上，不补播过去的时间
        nextTime = Math.max(nextTime, context.currentTime + (lastSource ? 0 : START_DELAY))
        source.start(nextTime)
        nextTime += buffer.duration
        lastSource = source
        if (useReadAloud.getState().status === 'loading') {
          useReadAloud.setState({ status: 'playing' })
        }
      }
      if (lastSource) {
        lastSource.onended = () => finish(playback)
      } else {
        finish(playback)
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        finish(playback)
        onError(error)
      }
    }
  })()
}
