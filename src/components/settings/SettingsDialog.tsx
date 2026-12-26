import clsx from 'clsx'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  IconDarkOutline16,
  IconDataOutline16,
  IconDownloadOutline16,
  IconFollowsystemOutline16,
  IconLightOutline16,
  IconLoadingOutline16,
  IconSettingsOutline16,
  IconUploadOutline14,
} from '../base/icons.js'
import {
  BackupError,
  clearHistory,
  exportHistory,
  importHistory,
  type ImportMode,
  type ImportResult,
} from '../../services/chat/backup.js'
import { buildHandoffDoc, type HandoffRound } from '../../services/chat/history/handoff.js'
import {
  BalanceError,
  fetchBalance,
  formatBalance,
  type BalanceInfo,
} from '../../services/api/balance.js'
import { getAndroidBridge, exportBlob, useBackHandler } from '../../services/nativeBridge.js'
import { getVisibleMessages } from '../../services/chat/branches.js'
import { useIsMobile } from '../../app/viewport.js'
import { sendHandoffMessage, useChatStore } from '../../services/chat/store.js'
import * as db from '../../services/chat/db.js'
import { regionCodes, getRegionName, provinces } from '../../services/location.js'
import {
  isChineseBrowser,
  setApiSource,
  setCustomModel,
  setCustomOrigin,
  setLocale,
  setLocation,
  setModel,
  setThemePreference,
  setThinkingEffort,
  setTtsVoice,
  useSettings,
  type ThemePreference,
} from '../../services/settings.js'
import { useTranslate, type TranslationKey, type TranslationMessage } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { ApiKeyConfirm, ApiKeyField, useApiKeyEditor } from './ApiKeyField.js'
import { closeSettings, useSettingsDialog, type SettingsSection } from './settingsDialogState.js'
import styles from './Settings.module.css'

/**
 * 设置弹窗：分「通用设置」（主题、语言、朗读音色、位置）与「数据管理」（API Key、导入、导出、删除）。
 * 桌面端为居中弹窗、左侧导航；移动端为底部弹层、导航横排在内容上方。
 * Android 返回键先关闭弹窗。
 */
export const SettingsDialog = () => {
  const open = useSettingsDialog((state) => state.open)
  useBackHandler(open, closeSettings)
  const historyImport = useHistoryImport()
  return open ? <SettingsContent historyImport={historyImport} /> : null
}

const sections: { value: SettingsSection; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'general',
    label: 'settingDialogAsideGeneralOptionLabel',
    icon: <IconSettingsOutline16 />,
  },
  { value: 'data', label: 'settingDialogAsideDataOptionLabel', icon: <IconDataOutline16 /> },
]

const SettingsContent = ({
  historyImport,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
}) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  // 打开时按调用方指定的分组选中，之后在弹窗内切换
  const [section, setSection] = useState(() => useSettingsDialog.getState().section)
  // 切换分组不丢失正在输入的 API Key
  const apiKeyEditor = useApiKeyEditor()
  const historyDelete = useHistoryDelete()
  const replacingHistory = useChatStore((state) => state.importingHistory)
  const historyBusy = historyImport.busy || historyDelete.busy || replacingHistory
  return (
    <>
      <Modal
        title={t('settings')}
        closable
        className={styles.dialog}
        mainClassName={styles.dialogMain}
        onClose={() => {
          if (!historyDelete.busy) {
            historyImport.dismiss()
            closeSettings()
          }
        }}
      >
        <div role="tablist" className={styles.navigation}>
          {sections.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={section === item.value}
              className={clsx(styles.navItem, section === item.value && styles.navItemActive)}
              onClick={() => setSection(item.value)}
            >
              {item.icon}
              {t(item.label)}
            </button>
          ))}
        </div>
        <div role="tabpanel" className={styles.content}>
          {section === 'general' ? (
            <>
              <ThemeSetting />
              <LocaleSetting />
              <ModelSetting />
              <ThinkingEffortSetting />
              <ApiSourceSetting />
              <TtsVoiceSetting />
              <LocationSetting />
              <AboutSetting />
            </>
          ) : (
            <>
              <ApiKeyField editor={apiKeyEditor} />
              <BalanceCard />
              <ImportHistory historyImport={historyImport} disabled={historyBusy} />
              <ExportHistory disabled={historyBusy} />
              <HandoffExport disabled={historyBusy} />
              <SettingCell
                label={t('deleteAllSessions')}
                status={null}
                action={
                  <Button
                    variant="dangerOutlined"
                    size="m"
                    className={styles.cellButton}
                    disabled={historyBusy}
                    onClick={historyDelete.open}
                  >
                    {t('delete')}
                  </Button>
                }
              />
              {isMobile ? <ApiKeyConfirm editor={apiKeyEditor} /> : null}
            </>
          )}
        </div>
      </Modal>
      {historyImport.file ? <ImportConfirm historyImport={historyImport} /> : null}
      {historyDelete.opened ? <DeleteAllConfirm historyDelete={historyDelete} /> : null}
    </>
  )
}

/** 删除确认保留在设置之上；失败可重试，成功只关闭确认弹窗。 */
const DeleteAllConfirm = ({
  historyDelete,
}: {
  historyDelete: ReturnType<typeof useHistoryDelete>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('deleteAllSessionsModalTitle')}
      className={styles.deleteConfirm}
      onClose={historyDelete.cancel}
      footer={
        <div className={styles.deleteActions} aria-busy={historyDelete.busy}>
          <Button
            variant="outlined"
            autoFocus
            disabled={historyDelete.busy}
            onClick={historyDelete.cancel}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="danger"
            disabled={historyDelete.busy}
            onClick={() => void historyDelete.confirm()}
          >
            {t(historyDelete.busy ? 'historyDeleting' : 'deleteAllSessions')}
          </Button>
        </div>
      }
    >
      {t('deleteAllSessionsModalDescription')}
    </Modal>
  )
}

const useHistoryDelete = () => {
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const deleting = useRef(false)

  const confirm = async () => {
    if (deleting.current) {
      return
    }
    deleting.current = true
    setBusy(true)
    try {
      await clearHistory()
      setOpened(false)
      showToast({ key: 'historyDeleted' })
    } catch {
      showToast({ key: 'historyDeleteFailed', type: 'error' })
    } finally {
      deleting.current = false
      setBusy(false)
    }
  }

  return {
    opened,
    busy,
    open: () => setOpened(true),
    cancel: () => {
      if (!deleting.current) {
        setOpened(false)
      }
    },
    confirm,
  }
}

const LocationSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const location = useSettings((state) => state.location)
  const province =
    location?.region === 'CN'
      ? provinces.find((item) => item.code === location.province)
      : undefined

  return (
    <SettingCell
      label={t('settingsLocation')}
      status={null}
      className={styles.locationCell}
      action={
        <div className={styles.locationSelectors}>
          {isChineseBrowser() ? (
            <>
              <Select
                ariaLabel={t('settingsLocationProvince')}
                className={styles.provinceSelect}
                value={province?.code ?? ''}
                placeholder={t('settingsLocationProvince')}
                options={provinces.map((item) => ({ value: item.code, label: item.name }))}
                onChange={(value) => {
                  if (value !== province?.code) {
                    setLocation({ region: 'CN', province: value })
                  }
                }}
              />
              <Select
                ariaLabel={t('settingsLocationCity')}
                className={styles.citySelect}
                value={province ? (location?.city ?? '') : ''}
                disabled={!province?.cities.length}
                placeholder={t('settingsLocationCity')}
                options={
                  province?.cities.map((item) => ({ value: item.code, label: item.name })) ?? []
                }
                onChange={(value) => {
                  if (province) {
                    setLocation({ region: 'CN', province: province.code, city: value })
                  }
                }}
              />
            </>
          ) : (
            <Select
              ariaLabel={t('settingsLocationRegion')}
              className={styles.regionSelect}
              value={location?.region ?? ''}
              placeholder={t('settingsLocationRegion')}
              options={regionCodes
                .map((code) => ({ value: code, label: getRegionName(code, locale) }))
                .sort((a, b) => a.label.localeCompare(b.label, locale))}
              onChange={(value) => setLocation({ region: value })}
            />
          )}
        </div>
      }
    />
  )
}

const LocaleSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  return (
    <SettingCell
      label={t('settingsLocalePreference')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsLocalePreference')}
          value={locale}
          options={[
            { value: 'zh-CN', label: t('settingsLocaleZhCN'), lang: 'zh-CN' },
            { value: 'en-US', label: t('settingsLocaleEnUS'), lang: 'en' },
          ]}
          onChange={setLocale}
        />
      }
    />
  )
}

/** 朗读音色：stella（海星，女声）/ tide（暗潮，男声）/ system（设备系统自带 TTS） */
const TtsVoiceSetting = () => {
  const t = useTranslate()
  const ttsVoice = useSettings((state) => state.ttsVoice)
  return (
    <SettingCell
      label={t('settingsTtsVoice')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsTtsVoice')}
          value={ttsVoice}
          options={[
            { value: 'stella', label: t('settingsTtsVoiceStella') },
            { value: 'tide', label: t('settingsTtsVoiceTide') },
            { value: 'system', label: t('settingsTtsVoiceSystem') },
          ]}
          onChange={setTtsVoice}
        />
      }
    />
  )
}

/** 模型选择：影响之后发送的消息；历史回复保留各自生成时的模型。自定义 API 源时由自定义模型名替代。 */
const ModelSetting = () => {
  const t = useTranslate()
  const model = useSettings((state) => state.model)
  const apiSource = useSettings((state) => state.apiSource)
  if (apiSource === 'custom') {
    return null
  }
  return (
    <SettingCell
      label={t('settingsModel')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsModel')}
          value={model}
          options={[
            { value: 'deepseek-flash', label: t('settingsModelFlash') },
            { value: 'deepseek-v4-pro', label: t('settingsModelV4Pro') },
          ]}
          onChange={setModel}
        />
      }
    />
  )
}

/** 思考强度（仅 DeepSeek 源）：low / high / max 三档，开启深度思考时生效。 */
const ThinkingEffortSetting = () => {
  const t = useTranslate()
  const effort = useSettings((state) => state.thinkingEffort)
  const apiSource = useSettings((state) => state.apiSource)
  if (apiSource === 'custom') {
    return null
  }
  return (
    <SettingCell
      label={t('settingsThinkingEffort')}
      status={null}
      action={
        <Select
          ariaLabel={t('settingsThinkingEffort')}
          value={effort}
          options={[
            { value: 'low', label: t('settingsThinkingEffortLow') },
            { value: 'high', label: t('settingsThinkingEffortHigh') },
            { value: 'max', label: t('settingsThinkingEffortMax') },
          ]}
          onChange={setThinkingEffort}
        />
      }
    />
  )
}

/** API 源：DeepSeek 官方或自定义 OpenAI 兼容接口（GLM / Qwen 等）。 */
const ApiSourceSetting = () => {
  const t = useTranslate()
  const apiSource = useSettings((state) => state.apiSource)
  const customOrigin = useSettings((state) => state.customOrigin)
  const customModel = useSettings((state) => state.customModel)
  return (
    <>
      <SettingCell
        label={t('settingsApiSource')}
        description={t('settingsApiSourceDescription')}
        status={null}
        action={
          <Select
            ariaLabel={t('settingsApiSource')}
            value={apiSource}
            options={[
              { value: 'deepseek', label: t('settingsApiSourceDeepseek') },
              { value: 'custom', label: t('settingsApiSourceCustom') },
            ]}
            onChange={setApiSource}
          />
        }
      />
      {apiSource === 'custom' ? (
        <>
          <SettingCell
            label={t('settingsCustomOrigin')}
            status={null}
            action={
              <input
                className={styles.customApiInput}
                value={customOrigin}
                placeholder="https://open.bigmodel.cn/api/paas/v4"
                spellCheck={false}
                onChange={(event) => setCustomOrigin(event.target.value)}
              />
            }
          />
          <SettingCell
            label={t('settingsCustomModel')}
            status={null}
            action={
              <input
                className={styles.customApiInput}
                value={customModel}
                placeholder="glm-4-flash"
                spellCheck={false}
                onChange={(event) => setCustomModel(event.target.value)}
              />
            }
          />
        </>
      ) : null}
    </>
  )
}

/** 导入确认：选择「导入（替换）」或「合并（追加新会话，重复跳过）」，叠在设置弹窗上 */
const ImportConfirm = ({
  historyImport,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
}) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('historyImportConfirmTitle')}
      className={styles.importConfirm}
      onClose={historyImport.cancel}
      footer={
        <>
          <Button variant="outlined" size="m" autoFocus onClick={historyImport.cancel}>
            {t('cancel')}
          </Button>
          <Button variant="outlined" size="m" onClick={() => void historyImport.confirm('merge')}>
            {t('importMergeConfirm')}
          </Button>
          <Button
            variant="dangerOutlined"
            size="m"
            onClick={() => void historyImport.confirm('replace')}
          >
            {t('historyImportConfirm')}
          </Button>
        </>
      }
    >
      <div className={styles.importConfirmText}>{t('importModeHint')}</div>
    </Modal>
  )
}

const themeOptions: { value: ThemePreference; label: TranslationKey; icon: ReactNode }[] = [
  {
    value: 'light',
    label: 'avatarMenuSettingsDialogThemeSelectLightOption',
    icon: <IconLightOutline16 />,
  },
  {
    value: 'dark',
    label: 'avatarMenuSettingsDialogThemeSelectDarkOption',
    icon: <IconDarkOutline16 />,
  },
  {
    value: 'system',
    label: 'avatarMenuSettingsDialogThemeSelectSystemOption',
    icon: <IconFollowsystemOutline16 />,
  },
]

/**
 * 主题项：标题下方浅色 / 深色 / 跟随系统三个选块。
 * 与下方语言选项连续排列。
 */
const ThemeSetting = () => {
  const t = useTranslate()
  const themePreference = useSettings((state) => state.themePreference)
  const label = t('avatarMenuSettingsDialogThemeItemLabel')
  return (
    <div className={styles.theme}>
      {label}
      <div role="radiogroup" aria-label={label} className={styles.themeOptions}>
        {themeOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={themePreference === option.value}
            className={clsx(
              styles.themeOption,
              themePreference === option.value && styles.themeOptionSelected
            )}
            onClick={() => setThemePreference(option.value)}
          >
            {option.icon}
            {t(option.label)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** `reason` 为失败原因的文案 key，展示时按当前语言翻译后填入 `message` 参数。 */
type Status = (TranslationMessage & { error?: boolean; reason?: TranslationKey }) | null

/** 导出失败附带原因：预期的错误用对应文案作原因，其他错误用错误信息。 */
const errorStatus = (key: TranslationKey, error: unknown): Status => ({
  key,
  ...(error instanceof BackupError
    ? {
        reason: error.key,
        params: error.params,
      }
    : { params: { message: error instanceof Error ? error.message : String(error) } }),
  error: true,
})

const SettingCell = ({
  label,
  description,
  status,
  action,
  className,
}: {
  label: string
  description?: string
  status: Status
  action: ReactNode
  className?: string
}) => {
  const t = useTranslate()
  return (
    <div className={clsx(styles.cell, styles.row, className)}>
      <div className={styles.text}>
        <div className={styles.label}>{label}</div>
        {status || description ? (
          <div className={clsx(styles.description, status?.error && styles.error)}>
            {status
              ? t(
                  status.key,
                  status.reason ? { message: t(status.reason, status.params) } : status.params
                )
              : description}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  )
}

/**
 * 账户余额卡片（数据管理分区）：进入设置或 Key 变化时自动查询 /user/balance，
 * 显示总余额与充值/赠送明细，可手动刷新。
 */
const BalanceCard = () => {
  const t = useTranslate()
  const apiKey = useSettings((state) => state.apiKey)
  const [state, setState] = useState<{
    status: 'loading' | 'ok' | 'error'
    infos?: BalanceInfo[]
    errorKey?: TranslationKey
    message?: string
    at?: number
  }>({ status: 'loading' })
  const requestIdRef = useRef(0)

  const refresh = useCallback(() => {
    const id = ++requestIdRef.current
    const key = apiKey
    if (!key) {
      setState({ status: 'error', errorKey: 'balanceNoKey' })
      return
    }
    setState((previous) => ({ ...previous, status: 'loading' }))
    void fetchBalance(key).then(
      (infos) => {
        if (requestIdRef.current === id) {
          setState({ status: 'ok', infos, at: Date.now() })
        }
      },
      (error: unknown) => {
        if (requestIdRef.current !== id) {
          return
        }
        if (error instanceof BalanceError) {
          if (error.kind === 'unauthorized') {
            setState({ status: 'error', errorKey: 'balanceUnauthorized' })
          } else {
            setState({ status: 'error', errorKey: 'balanceLoadFailed', message: error.message })
          }
        } else {
          setState({
            status: 'error',
            errorKey: 'balanceLoadFailed',
            message: error instanceof Error ? error.message : String(error),
          })
        }
      }
    )
  }, [apiKey])

  useEffect(() => {
    refresh()
  }, [refresh])

  const pad = (value: number, length = 2) => String(value).padStart(length, '0')
  const formatTime = (at: number) => {
    const date = new Date(at)
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  }
  const description =
    state.status === 'ok' && state.infos
      ? state.infos
          .map((info) => {
            const detail = [
              `${t('balanceToppedUp')} ${formatBalance({ ...info, total_balance: info.topped_up_balance })}`,
              `${t('balanceGranted')} ${formatBalance({ ...info, total_balance: info.granted_balance })}`,
            ].join(' · ')
            return `${formatBalance(info)}（${detail}）`
          })
          .join('　') +
        (state.at ? `　${t('balanceUpdatedAt', { time: formatTime(state.at) })}` : '')
      : undefined
  const errorStatusValue: Status =
    state.status === 'error'
      ? {
          key: state.errorKey ?? 'balanceLoadFailed',
          ...(state.message ? { params: { message: state.message } } : {}),
          error: true,
        }
      : null

  return (
    <SettingCell
      label={t('balanceTitle')}
      description={description}
      status={errorStatusValue}
      action={
        <Button
          variant="outlined"
          size="m"
          className={styles.cellButton}
          aria-busy={state.status === 'loading'}
          disabled={state.status === 'loading'}
          onClick={refresh}
        >
          {state.status === 'loading' ? <IconLoadingOutline16 /> : t('balanceRefresh')}
        </Button>
      }
    />
  )
}

/** 选文件后选择导入模式；确认后检查文件并执行导入，任何错误都提示导入失败（含行号/原因）。 */
const useHistoryImport = () => {
  const [file, setFile] = useState<File | null>(null)
  const [progress, setProgress] = useState<{ processed: number; total?: number } | null>(null)
  const [status, setStatus] = useState<Status>(null)
  const importing = useRef(false)

  const describeResult = (result: ImportResult): Status => {
    if (result.sessions === 0 && result.duplicate) {
      return { key: 'importDuplicateSkipped' }
    }
    if (result.messages !== undefined) {
      return {
        key: 'importDoneWithMessages',
        params: {
          sessions: result.sessions,
          messages: result.messages,
          skipped: result.skipped,
        },
      }
    }
    return {
      key: result.sessions === 1 ? 'historyImportedOne' : 'historyImported',
      params: { count: result.sessions },
    }
  }

  const confirm = async (selected: ImportMode) => {
    if (!file || importing.current) {
      return
    }
    importing.current = true
    const target = file
    setFile(null)
    setProgress({ processed: 0 })
    setStatus(null)
    try {
      const result = await importHistory(target, selected, (processed, total) =>
        setProgress({ processed, total })
      )
      setStatus(describeResult(result))
    } catch (error) {
      setStatus(errorStatus('historyImportFailed', error))
    } finally {
      importing.current = false
      setProgress(null)
    }
  }

  return {
    file,
    busy: progress !== null,
    progress,
    status,
    select: setFile,
    cancel: () => setFile(null),
    dismiss: () => {
      setFile(null)
      setStatus(null)
    },
    confirm,
  }
}

/** 导入 = 覆盖：用选中文件替换本地全部会话与附件。 */
const ImportHistory = ({
  historyImport,
  disabled,
}: {
  historyImport: ReturnType<typeof useHistoryImport>
  disabled: boolean
}) => {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const { progress } = historyImport

  return (
    <SettingCell
      className={progress ? styles.importing : undefined}
      label={t('historyImport')}
      description={t('historyImportDescription')}
      status={historyImport.status}
      action={
        <>
          <Button
            variant="outlined"
            size="m"
            className={clsx(styles.cellButton, styles.uploadButton)}
            aria-busy={historyImport.busy}
            aria-label={historyImport.busy ? t('historyImport') : undefined}
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
          >
            {progress ? (
              <IconLoadingOutline16 />
            ) : (
              <>
                <IconUploadOutline14 />
                {t('upload')}
              </>
            )}
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,.md,.markdown,.json,application/zip,application/x-zip-compressed,application/json,text/markdown"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) {
                historyImport.select(file)
              }
            }}
          />
          {progress?.total !== undefined && (
            <div className={styles.importProgress}>
              <div
                className={styles.importTrack}
                role="progressbar"
                aria-label={t('historyImport')}
                aria-valuemin={0}
                aria-valuemax={progress.total}
                aria-valuenow={progress.processed}
              >
                <span
                  style={{
                    width: `${progress.total ? (progress.processed / progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <span>
                {progress.processed} / {progress.total}
              </span>
            </div>
          )}
        </>
      }
    />
  )
}

/** assistant 回复的正文（取文本块拼接）。 */
const assistantText = (message: { blocks: { type: string; text?: string }[] }): string =>
  message.blocks.map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join('')

/** 交接包内容范围（轮数）；默认最近 20 轮，避免超长对话超出模型上下文限制。 */
type HandoffRange = '10' | '20' | '50' | 'all'
const HANDOFF_RANGE_LIMITS: Record<HandoffRange, number> = {
  '10': 10,
  '20': 20,
  '50': 50,
  all: Number.POSITIVE_INFINITY,
}
/** 单次强制发送的字符上限：超出会截断，避免请求体过大导致渲染进程崩溃/服务端拒绝。 */
const MAX_HANDOFF_SEND_CHARS = 12000

/**
 * 交接包：在设置里选择任意对话与内容范围，自动导出原文（Chatbox 同款 md），
 * 可附加一段「人物提示词 / 人设」；点击生成后**直接新开会话并把内容强制发送**。
 * 内容超过发送上限时截断并提示；超出模型上下文限制时服务端错误会显示在新会话气泡中。
 */
const useHandoff = () => {
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const [persona, setPersona] = useState('')
  const sessions = useChatStore((state) => state.sessions)
  const [selectedId, setSelectedId] = useState('')
  const [range, setRange] = useState<HandoffRange>('20')

  const open = () => {
    const state = useChatStore.getState()
    setSelectedId(state.activeId ?? state.sessions[0]?.id ?? '')
    setOpened(true)
  }

  const generate = async () => {
    if (busy) {
      return
    }
    setBusy(true)
    setStatus(null)
    // 先关闭弹窗、等一帧让 React 卸载（释放弹窗与数百个会话选项的 DOM），
    // 再读取长会话对象——避免「弹窗 + 长会话对象 + 新会话渲染」内存峰值叠加被系统杀掉。
    setOpened(false)
    await new Promise((resolve) => setTimeout(resolve, 200))
    try {
      const state = useChatStore.getState()
      const targetId = selectedId || state.activeId
      if (!targetId) {
        showToast({ key: 'handoffNoSession' })
        return
      }
      const cached = Object.hasOwn(state.sessionCache, targetId)
        ? state.sessionCache[targetId]
        : undefined
      const session = cached ?? (await db.loadSession(targetId))
      if (!session) {
        showToast({ key: 'handoffNoSession' })
        return
      }
      // 低内存取内容：从会话末尾**倒序**累计轮数与字符，达到范围/字符预算即停。
      // 不先构造全部轮次的数组，再截断——长对话（数千条）在低端设备上会撑爆渲染进程。
      const allMessages = getVisibleMessages(session)
      const roundLimit = HANDOFF_RANGE_LIMITS[range]
      const charBudget = MAX_HANDOFF_SEND_CHARS - 1000
      const picked: HandoffRound[] = []
      let characters = 0
      let userCount = 0
      for (let index = allMessages.length - 1; index >= 0; index -= 1) {
        const message = allMessages[index]
        const content = (message.role === 'user' ? message.content : assistantText(message)).trim()
        if (!content) {
          continue
        }
        const isUser = message.role === 'user'
        // 轮数以 user 为起点：已达上限时不再继续向前取
        if (isUser && userCount >= roundLimit) {
          break
        }
        picked.unshift({ role: message.role, content })
        if (isUser) {
          userCount += 1
        }
        characters += content.length + 16
        if (characters > charBudget) {
          break
        }
      }
      if (picked.length === 0) {
        showToast({ key: 'handoffEmptyRounds' })
        return
      }
      let doc = buildHandoffDoc(persona, picked, new Date())
      let truncated = characters >= charBudget
      if (doc.length > MAX_HANDOFF_SEND_CHARS) {
        doc = `${doc.slice(0, MAX_HANDOFF_SEND_CHARS)}\n\n[内容过长，已截断]`
        truncated = true
      }
      // 强制发送：新开会话，交接内容作为首条 user 消息直接提交（不经过输入框/草稿）
      if (!sendHandoffMessage(doc)) {
        showToast({ key: 'handoffSendFailed' })
        return
      }
      // 截断与发送完成合并为一条提示，避免后一条 toast 覆盖前一条
      showToast({ key: truncated ? 'handoffSentTruncated' : 'handoffSent' })
    } catch (error) {
      showToast(errorStatus('handoffGenerateFailed', error) ?? { key: 'handoffGenerateFailed' })
    } finally {
      setBusy(false)
    }
  }

  return {
    opened,
    busy,
    status,
    persona,
    setPersona,
    sessions,
    selectedId,
    setSelectedId,
    range,
    setRange,
    open,
    close: () => setOpened(false),
    generate,
  }
}

const HandoffDialog = ({ handoff }: { handoff: ReturnType<typeof useHandoff> }) => {
  const t = useTranslate()
  return (
    <Modal
      title={t('handoffDialogTitle')}
      className={styles.handoffDialog}
      onClose={handoff.close}
      footer={
        <>
          <Button
            variant="outlined"
            size="m"
            autoFocus
            disabled={handoff.busy}
            onClick={handoff.close}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            size="m"
            aria-busy={handoff.busy}
            disabled={handoff.busy}
            onClick={() => void handoff.generate()}
          >
            {t('handoffGenerateButton')}
          </Button>
        </>
      }
    >
      <div className={styles.handoffBody}>
        <label className={styles.handoffField}>
          <span>{t('handoffSelectSession')}</span>
          {/* 原生 select：数百个会话也只是原生选项，不创建 DOM 节点，避免弹窗占用过多内存 */}
          <select
            className={styles.handoffSelect}
            value={handoff.selectedId}
            onChange={(event) => handoff.setSelectedId(event.target.value)}
          >
            {handoff.sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.title || t('untitledChat')}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.handoffField}>
          <span>{t('handoffRangeLabel')}</span>
          <Select
            ariaLabel={t('handoffRangeLabel')}
            value={handoff.range}
            options={[
              { value: '20', label: t('handoffRange20') },
              { value: '50', label: t('handoffRange50') },
              { value: '10', label: t('handoffRange10') },
              { value: 'all', label: t('handoffRangeAll') },
            ]}
            onChange={handoff.setRange}
          />
        </label>
        <label className={styles.handoffField}>
          <span>{t('handoffPersonaLabel')}</span>
          <textarea
            rows={3}
            placeholder={t('handoffPersonaPlaceholder')}
            value={handoff.persona}
            onChange={(event) => handoff.setPersona(event.target.value)}
          />
        </label>
        <div className={styles.description}>{t('handoffAutoExportHint')}</div>
        {handoff.status ? (
          <div className={clsx(styles.description, styles.error)}>
            {handoff.status.reason
              ? t(handoff.status.key, { message: t(handoff.status.reason, handoff.status.params) })
              : t(handoff.status.key, handoff.status.params)}
          </div>
        ) : null}
      </div>
    </Modal>
  )
}

/** 生成交接包入口（数据管理分区）。 */
const HandoffExport = ({ disabled }: { disabled: boolean }) => {
  const t = useTranslate()
  const handoff = useHandoff()
  return (
    <>
      <SettingCell
        label={t('handoffGenerate')}
        description={t('handoffGenerateDescription')}
        status={null}
        action={
          <Button
            variant="outlined"
            size="m"
            className={styles.cellButton}
            disabled={disabled}
            onClick={handoff.open}
          >
            {t('generate')}
          </Button>
        }
      />
      {handoff.opened ? <HandoffDialog handoff={handoff} /> : null}
    </>
  )
}

/**
 * 设置页「关于」（通用设置最下方）：外壳版本、WebView 内核版本、低版本提示与最近崩溃日志。
 * 内核能力以 navigator.userAgent 的 Chrome/xxx 为准（厂商包版本号不代表内核版本）。
 */
const AboutSetting = () => {
  const t = useTranslate()
  const bridge = getAndroidBridge()
  const version = bridge?.getAppVersion() ?? 'web'
  const chromeVersion = Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0)
  const webViewPackage = bridge?.getWebViewVersionString?.() ?? ''
  const crashLog = bridge?.getLastCrashLog?.() ?? ''
  const description = [
    t('aboutAppVersion', { version }),
    chromeVersion > 0 ? t('aboutAppWebView', { version: chromeVersion }) : '',
    chromeVersion > 0 && chromeVersion < 87 ? t('aboutAppWebViewLow') : '',
    webViewPackage && webViewPackage !== `${chromeVersion}`
      ? t('aboutAppWebViewPackage', { version: webViewPackage })
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <SettingCell label={t('aboutApp')} description={description} status={null} action={null} />
      {crashLog ? (
        <details className={styles.crashLog}>
          <summary>{t('aboutCrashLog')}</summary>
          <pre>{crashLog}</pre>
        </details>
      ) : null}
    </>
  )
}
/** 将全部会话及图片导出为 ZIP 文件并下载；Android 走 JS 桥写入下载目录 */
const ExportHistory = ({ disabled }: { disabled: boolean }) => {
  const t = useTranslate()
  const empty = useChatStore((state) => state.sessions.length === 0)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)

  const onExport = async () => {
    setBusy(true)
    setStatus(null)
    try {
      const { name, blob } = await exportHistory()
      await exportBlob(name, blob)
    } catch (error) {
      setStatus(errorStatus('historyExportFailed', error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCell
      label={t('exportAllLabel')}
      description={t('historyExportDescription')}
      status={status}
      action={
        <Button
          variant="outlined"
          size="m"
          className={styles.cellButton}
          disabled={disabled || busy || empty}
          onClick={() => void onExport()}
        >
          <IconDownloadOutline16 />
          {t('exportAllDownload')}
        </Button>
      }
    />
  )
}
