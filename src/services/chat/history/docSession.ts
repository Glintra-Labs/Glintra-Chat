import { createId } from '../../../utils/id.js'
import { normalizeSession } from '../branches.js'
import type { FileAttachment, Message, Session } from '../types.js'
import type { ImportedDoc } from './importDoc.js'

/** 导出时间原文转毫秒时间戳；无法解析时用当前时间，避免会话时间错乱。 */
export const parseExportedTime = (value: string | undefined, fallback: number): number => {
  if (!value) {
    return fallback
  }
  // Chatbox 格式「2026-12-13 10:20」不是 ISO，补 T 后各引擎都可解析。
  const parsed = Date.parse(value.includes('T') ? value : value.replace(' ', 'T'))
  return Number.isNaN(parsed) ? fallback : parsed
}

/** 取会话首条消息的正文，作为合并去重 key 的一部分。 */
export const firstMessageText = (session: Session): string => {
  const first = session.messages[0]
  if (!first) {
    return ''
  }
  return first.role === 'user'
    ? first.content
    : first.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
}

/** 去重 key：sha256(会话标题 + 首条消息内容)。 */
export const importKeyOf = async (title: string, firstContent: string): Promise<string> => {
  const bytes = new TextEncoder().encode(`${title}\n${firstContent}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export const sessionKeyOf = (session: Session): Promise<string> =>
  importKeyOf(session.title, firstMessageText(session))

/**
 * 把适配器解析出的文档转换为本地会话。
 * 文本导入没有分支 / 思考 / 时间戳：消息按线性单分支排列，导入的回复一律
 * prefix: false（不可续写、不进入续写上下文），符合 history/toLocal.ts 的既有约定。
 */
export const docToSession = (doc: ImportedDoc, now: number): Session => {
  const createdAt = parseExportedTime(doc.meta.exportedAt, now)
  const messages: Message[] = doc.turns.map((turn) => {
    if (turn.role === 'user') {
      return {
        id: createId(),
        role: 'user',
        content: turn.content,
        files: turn.attachments.map(
          (attachment): FileAttachment => ({
            id: createId(),
            serverId: null,
            name: attachment.name,
            size: attachment.sizeBytes,
            isImage: true,
            mimeType: '',
          })
        ),
        createdAt,
      }
    }
    return {
      id: createId(),
      role: 'assistant',
      createdAt,
      model: null,
      prefix: false,
      status: 'done',
      blocks: [{ type: 'text', text: turn.content }],
    }
  })
  // rootMessageId 留空（undefined），由 normalizeSession 规范化线性消息为单分支。
  return normalizeSession({
    id: createId(),
    title: doc.meta.title,
    createdAt,
    updatedAt: now,
    messages,
  })
}
