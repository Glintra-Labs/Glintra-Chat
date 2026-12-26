import { create } from 'zustand'
import type { TtsVoice } from './api/speech.js'
import type { ChatModel } from './api/types.js'
import { normalizeLocation, type UserLocation } from './location.js'

export type Locale = 'zh-CN' | 'en-US'

/** 主题偏好；默认跟随系统 */
export type ThemePreference = 'light' | 'dark' | 'system'

/** 本机设置，存 localStorage：API Key、语言、主题、位置、朗读音色、深度思考与智能搜索开关、侧边栏收起状态、模型、自定义 API、思考强度 */
export type ApiSource = 'deepseek' | 'custom'
/** DeepSeek 思考强度（Anthropic 格式 effort）：low / high / max。 */
export type ThinkingEffort = 'low' | 'high' | 'max'

type Settings = {
  apiKey: string | null
  locale: Locale
  themePreference: ThemePreference
  location: UserLocation | null
  ttsVoice: TtsVoice
  thinking: boolean
  search: boolean
  siderCollapsed: boolean
  /** 发送消息使用的模型；请求时用当前值，历史回复保留各自的模型。 */
  model: ChatModel
  /** API 源：DeepSeek 官方或自定义 OpenAI 兼容接口（GLM / Qwen 等）。 */
  apiSource: ApiSource
  /** 自定义 API 的 Base URL（如 https://open.bigmodel.cn/api/paas/v4）。 */
  customOrigin: string
  /** 自定义 API 的模型名（如 glm-4-flash / qwen-max）。 */
  customModel: string
  /** 思考强度（仅 DeepSeek 源，开启思考时生效）。 */
  thinkingEffort: ThinkingEffort
}

const KEYS = {
  apiKey: 'chat-demo:api-key',
  locale: 'chat-demo:locale',
  location: 'chat-demo:location',
  themePreference: 'chat-demo:theme-preference',
  ttsVoice: 'chat-demo:tts-voice',
  thinking: 'chat-demo:thinking',
  search: 'chat-demo:search',
  siderCollapsed: 'chat-demo:sider-collapsed',
  model: 'chat-demo:model',
  apiSource: 'chat-demo:api-source',
  customOrigin: 'chat-demo:custom-origin',
  customModel: 'chat-demo:custom-model',
  thinkingEffort: 'chat-demo:thinking-effort',
} as const

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string | null) => {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // 存储不可用时只在内存中生效
  }
}

/**
 * 位置选择模式跟随浏览器语言，与应用内选择的界面语言无关。
 * 使用 navigator.languages 里第一个可用语言判断（zh 开头 → 中文，其余 → 英文）。
 */
export const isChineseBrowser = (): boolean => {
  if (typeof navigator === 'undefined') {
    return true
  }
  const languages =
    Array.isArray(navigator.languages) && navigator.languages.length > 0
      ? navigator.languages
      : [navigator.language ?? 'zh']
  const first = languages.find((language) => typeof language === 'string' && language.length > 0)
  return (first ?? 'zh').toLowerCase().startsWith('zh')
}

/**
 * 界面语言：优先用户手动保存的选择；否则按系统语言自动判断
 * （中文系统 → 简体中文，其他语言（包括非中/英）→ 英文）。
 */
const initialLocale = (): Locale => {
  const saved = read(KEYS.locale)
  if (saved === 'zh-CN' || saved === 'en-US') {
    return saved
  }
  return isChineseBrowser() ? 'zh-CN' : 'en-US'
}

const initialLocation = (): UserLocation | null => {
  try {
    const location = normalizeLocation(JSON.parse(read(KEYS.location) ?? 'null'))
    if (!location) {
      return null
    }
    return isChineseBrowser()
      ? location.region === 'CN' && location.province
        ? location
        : null
      : { region: location.region }
  } catch {
    return null
  }
}

/** 未保存过时跟随系统 */
const initialThemePreference = (): ThemePreference => {
  const saved = read(KEYS.themePreference)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

/** 未保存过时使用服务端默认音色 stella（海星） */
const initialTtsVoice = (): TtsVoice => {
  const saved = read(KEYS.ttsVoice)
  return saved === 'tide' || saved === 'system' ? saved : 'stella'
}

/** 未保存过时默认 deepseek-flash；只接受已知模型名 */
const initialModel = (): ChatModel =>
  read(KEYS.model) === 'deepseek-v4-pro' ? 'deepseek-v4-pro' : 'deepseek-flash'

/** 未保存过时默认 DeepSeek 官方源 */
const initialApiSource = (): ApiSource =>
  read(KEYS.apiSource) === 'custom' ? 'custom' : 'deepseek'

/** 未保存过时默认 high；只接受 low / max */
const initialThinkingEffort = (): ThinkingEffort => {
  const saved = read(KEYS.thinkingEffort)
  return saved === 'low' || saved === 'max' ? saved : 'high'
}

export const useSettings = create<Settings>(() => ({
  apiKey: read(KEYS.apiKey),
  locale: initialLocale(),
  location: initialLocation(),
  themePreference: initialThemePreference(),
  ttsVoice: initialTtsVoice(),
  thinking: read(KEYS.thinking) === 'true',
  search: read(KEYS.search) === 'true',
  siderCollapsed: read(KEYS.siderCollapsed) === 'true',
  model: initialModel(),
  apiSource: initialApiSource(),
  customOrigin: read(KEYS.customOrigin) ?? '',
  customModel: read(KEYS.customModel) ?? '',
  thinkingEffort: initialThinkingEffort(),
}))

export const setLocale = (locale: Locale) => {
  write(KEYS.locale, locale)
  useSettings.setState({ locale })
}

export const setLocation = (value: UserLocation | null) => {
  const location = normalizeLocation(value)
  write(KEYS.location, location ? JSON.stringify(location) : null)
  useSettings.setState({ location })
}

export const setThemePreference = (themePreference: ThemePreference) => {
  write(KEYS.themePreference, themePreference)
  useSettings.setState({ themePreference })
}

export const setTtsVoice = (ttsVoice: TtsVoice) => {
  write(KEYS.ttsVoice, ttsVoice)
  useSettings.setState({ ttsVoice })
}

export const setApiKey = (apiKey: string | null) => {
  write(KEYS.apiKey, apiKey)
  useSettings.setState({ apiKey })
}

export const setThinking = (thinking: boolean) => {
  write(KEYS.thinking, String(thinking))
  useSettings.setState({ thinking })
}

export const setModel = (model: ChatModel) => {
  write(KEYS.model, model)
  useSettings.setState({ model })
}

export const setApiSource = (apiSource: ApiSource) => {
  write(KEYS.apiSource, apiSource)
  useSettings.setState({ apiSource })
}

export const setCustomOrigin = (customOrigin: string) => {
  write(KEYS.customOrigin, customOrigin)
  useSettings.setState({ customOrigin })
}

export const setCustomModel = (customModel: string) => {
  write(KEYS.customModel, customModel)
  useSettings.setState({ customModel })
}

export const setThinkingEffort = (thinkingEffort: ThinkingEffort) => {
  write(KEYS.thinkingEffort, thinkingEffort)
  useSettings.setState({ thinkingEffort })
}

/** 当前请求实际使用的 API Base URL：自定义源优先，否则 DeepSeek 官方（构建期默认）。 */
export const effectiveApiOrigin = (): string => {
  const { apiSource, customOrigin } = useSettings.getState()
  const trimmed = customOrigin.trim().replace(/\/+$/, '')
  return apiSource === 'custom' && trimmed ? trimmed : __API_ORIGIN__
}

/** 当前请求实际使用的模型名。 */
export const effectiveModel = (): ChatModel => {
  const { apiSource, customModel, model } = useSettings.getState()
  return apiSource === 'custom' && customModel.trim() ? customModel.trim() : model
}

export const setSearch = (search: boolean) => {
  write(KEYS.search, String(search))
  useSettings.setState({ search })
}

export const setSiderCollapsed = (siderCollapsed: boolean) => {
  write(KEYS.siderCollapsed, String(siderCollapsed))
  useSettings.setState({ siderCollapsed })
}
