import type { TranslationKey, TranslationParams } from '../../../i18n/index.js'
import * as db from '../db.js'
import type { Session } from '../types.js'
import { fail, BackupError } from './errors.js'
import { parseChatboxMd } from './chatboxMd.js'
import { docToSession, sessionKeyOf } from './docSession.js'
import { parseGenericJson } from './genericJson.js'
import type { ImportedDoc } from './importDoc.js'

/** 导入模式：替换（清空后写入，现有行为）或合并（作为新会话追加，去重）。 */
export type ImportMode = 'replace' | 'merge'

export type ImportResult = {
  /** 新增会话数；合并命中重复时为 0。 */
  sessions: number
  /** 文本导入的消息总数；ZIP 导入无此统计。 */
  messages?: number
  /** 跳过的空消息数 +（合并时）重复会话数。 */
  skipped: number
  duplicate: boolean
}

export type ImportProgressCallback = (processed: number, total: number) => void

const WORKER_THRESHOLD_BYTES = 5 * 1024 * 1024

/** 大文件（>5MB）走 Worker 解析，不阻塞主线程；小文件直接同步解析。 */
export const parseTextDoc = (text: string, kind: 'md' | 'json'): Promise<ImportedDoc> => {
  if (text.length > WORKER_THRESHOLD_BYTES && typeof Worker !== 'undefined') {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./importTextWorker.ts', import.meta.url))
      worker.onmessage = (
        event: MessageEvent<{ ok: boolean; doc?: ImportedDoc; error?: object }>
      ) => {
        worker.terminate()
        const { ok, doc, error } = event.data
        if (ok && doc) {
          resolve(doc)
        } else if (error) {
          reject(reviveError(error))
        } else {
          reject(new BackupError('importNoMessages'))
        }
      }
      worker.onerror = () => {
        worker.terminate()
        reject(new BackupError('importParseFailed'))
      }
      worker.postMessage({ text, kind })
    })
  }
  return Promise.resolve(kind === 'json' ? parseGenericJson(text) : parseChatboxMd(text))
}

/** Worker 无法跨线程序列化 Error 实例，按 BackupError 字段还原。 */
const reviveError = (error: object): Error => {
  const record = error as {
    name?: string
    message?: string
    key?: TranslationKey
    params?: TranslationParams
  }
  return record.name === 'BackupError' && record.key
    ? new BackupError(record.key, record.params)
    : new Error(record.message)
}

const lineCount = (text: string) => text.split('\n').length

/** 把现有会话全部复制进暂存；提交用暂存整体替换，合并必须带上现有记录。 */
const stageExistingSessions = async (): Promise<Session[]> => {
  const summaries = await db.loadSessionSummaries()
  const existing: Session[] = []
  for (const summary of summaries) {
    const session = await db.loadSession(summary.id)
    if (session) {
      existing.push(session)
    }
  }
  await db.addStagingSessions(existing)
  return existing
}

/**
 * 把解析出的会话写入暂存（替换 / 合并两种模式共用）。
 * 替换：清空后写入全部；合并：现有会话保留，新会话按 sha256(标题+首条消息) 查重后追加
 * （同一个归档内的重复也会去重）。全部写入暂存后由 commitStaging 原子提交，
 * 中途失败时正式数据不变，整体回滚。
 */
export const stageSessions = async (
  sessions: Session[],
  mode: ImportMode,
  onProgress?: ImportProgressCallback
): Promise<ImportResult> => {
  if (mode === 'replace') {
    const batchSize = 32
    for (let index = 0; index < sessions.length; index += batchSize) {
      await db.addStagingSessions(sessions.slice(index, index + batchSize))
      onProgress?.(Math.min(index + batchSize, sessions.length), sessions.length)
    }
    return {
      sessions: sessions.length,
      messages: sessions.reduce((sum, session) => sum + session.messages.length, 0),
      skipped: 0,
      duplicate: false,
    }
  }
  const existing = await stageExistingSessions()
  const existingKeys = new Set(await Promise.all(existing.map(sessionKeyOf)))
  const accepted: Session[] = []
  let skipped = 0
  let messages = 0
  for (const session of sessions) {
    const key = await sessionKeyOf(session)
    if (existingKeys.has(key)) {
      skipped += 1
      continue
    }
    existingKeys.add(key)
    accepted.push(session)
    messages += session.messages.length
    onProgress?.(accepted.length + skipped, sessions.length)
  }
  await db.addStagingSessions(accepted)
  return {
    sessions: accepted.length,
    messages,
    skipped,
    duplicate: accepted.length === 0,
  }
}

/**
 * 文本导入写入流程，在 replaceHistory 的 write 回调里执行（暂存已清空）。
 * 进度按「行 + 写入步」单调推进；空文档 / 无消息明确报错。
 */
export const writeTextImport = async (
  text: string,
  kind: 'md' | 'json',
  mode: ImportMode,
  onProgress?: ImportProgressCallback
): Promise<ImportResult> => {
  const total = lineCount(text) + 2
  const now = Date.now()
  const doc = await parseTextDoc(text, kind)
  onProgress?.(total - 2, total)
  // 交接包（# 交接包）与普通 Chatbox md 一样解析为完整会话：
  // 全部原文恢复，人设（如有）以首条 user 消息的形式随上下文继承。
  const session = docToSession(doc, now)
  if (session.messages.length === 0) {
    fail('importNoMessages')
  }
  const result = await stageSessions([session], mode, (processed) =>
    onProgress?.(total - 2 + processed, total)
  )
  onProgress?.(total, total)
  return { ...result, skipped: result.skipped + doc.skippedTurns }
}
