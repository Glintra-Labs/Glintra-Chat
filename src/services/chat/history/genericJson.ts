import { translate } from '../../../i18n/index.js'
import type { ImportedAttachment, ImportedDoc, ImportedMeta, ImportedTurn } from './importDoc.js'
import { fail } from './errors.js'

/**
 * 通用 JSON 适配器（P0-3）。
 *
 * 输入结构：
 *   {
 *     "title": "小D",
 *     "exported_at": "2026-12-13 10:20",
 *     "source": "chatbox-md",
 *     "messages": [
 *       { "role": "user", "content": "……", "attachments": [] },
 *       { "role": "assistant", "content": "……", "attachments": [] }
 *     ]
 *   }
 *
 * - role 只接受 user / assistant / system；system 消息按 user 导入（本地消息模型没有
 *   system 角色，保留其内容与顺序，不污染其他消息）；
 * - 空内容且无附件的消息跳过；
 * - 任何结构问题都报错并指出「第 N 条消息 + 原因」；JSON 语法错误额外指出行号。
 */

/** 从 V8 的 JSON 语法错误消息里提取行号（1 起始）；无法定位时返回 undefined。 */
const errorLineOf = (text: string, error: unknown): number | undefined => {
  const message = error instanceof Error ? error.message : String(error)
  // 新格式：「Expected ... in JSON at position 8 (line 1 column 9)」
  const lineColumn = /\(line (\d+) column (\d+)\)/.exec(message)
  if (lineColumn) {
    return Number(lineColumn[1])
  }
  // 旧格式：「... at position 1234」
  const position = /at position (\d+)/.exec(message)
  if (!position) {
    return undefined
  }
  const prefix = text.slice(0, Number(position[1]))
  return 1 + (prefix.match(/\n/g)?.length ?? 0)
}

type JsonRecord = { [key: string]: unknown }

/** 显式转换（不依赖编译器对 isRecord 的收窄）。 */
const toRecord = (value: unknown): JsonRecord | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null

const toAttachment = (item: unknown, line: number): ImportedAttachment => {
  const record = toRecord(item)
  const name = record?.name
  if (!record || typeof name !== 'string' || name === '') {
    throw fail('importJsonAttachmentInvalid', {
      line,
      reason: translate('importJsonAttachmentReason'),
    })
  }
  const size = record.size
  const sizeBytes =
    typeof size === 'number' && Number.isFinite(size) && size > 0 ? Math.round(size) : 0
  // 文本导入不还原附件原件，仅保留文件名与大小展示。
  return { name, sizeBytes, available: false }
}

const toTurn = (item: unknown, index: number): ImportedTurn => {
  const line = index + 1
  const record = toRecord(item)
  if (!record) {
    throw fail('importJsonInvalidMessage', { line, reason: translate('importJsonMessageReason') })
  }
  const role = record.role
  if (role !== 'user' && role !== 'assistant' && role !== 'system') {
    throw fail('importJsonInvalidMessage', { line, reason: translate('importJsonRoleInvalid') })
  }
  const content = record.content
  if (typeof content !== 'string') {
    throw fail('importJsonInvalidMessage', { line, reason: translate('importJsonContentInvalid') })
  }
  const rawAttachments = record.attachments
  const attachments =
    rawAttachments === undefined ? [] : Array.isArray(rawAttachments) ? rawAttachments : null
  if (attachments === null) {
    throw fail('importJsonInvalidMessage', {
      line,
      reason: translate('importJsonAttachmentsInvalid'),
    })
  }
  return {
    role: role === 'system' ? 'user' : role,
    content,
    attachments: attachments.map((entry) => toAttachment(entry, line)),
  }
}

export const parseGenericJson = (text: string): ImportedDoc => {
  if (text.trim() === '') {
    throw fail('importEmptyFile')
  }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (error) {
    const line = errorLineOf(text, error)
    const reason = error instanceof Error ? error.message : String(error)
    throw fail('importJsonInvalid', line === undefined ? { reason } : { line, reason })
  }
  const doc = toRecord(data)
  const messages = doc === null ? null : Array.isArray(doc.messages) ? doc.messages : null
  if (doc === null || messages === null) {
    throw fail('importJsonInvalidDoc')
  }
  const meta: ImportedMeta = {
    title: typeof doc.title === 'string' ? doc.title : '',
    exportedAt: typeof doc.exported_at === 'string' ? doc.exported_at : undefined,
    model: typeof doc.source === 'string' ? doc.source : undefined,
    isHandoff: false,
  }
  const turns: ImportedTurn[] = []
  let skippedTurns = 0
  messages.forEach((item: unknown, index: number) => {
    const turn = toTurn(item, index)
    if (turn.content.trim() === '' && turn.attachments.length === 0) {
      skippedTurns += 1
      return
    }
    turns.push(turn)
  })
  return { meta, turns, skippedTurns }
}
