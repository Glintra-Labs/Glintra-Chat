/**
 * 文本类导入（Markdown / JSON 适配器）共用的中间结构。
 * 两个适配器都解析成 ImportedDoc，再由 docSession.ts 转成本地 Session。
 */

export type ImportedAttachment = {
  name: string
  sizeBytes: number
  /** 文本导入永远没有附件原件；附件只展示文件名与大小，不进入请求。 */
  available: false
}

export type ImportedTurn = {
  role: 'user' | 'assistant'
  content: string
  attachments: ImportedAttachment[]
}

export type ImportedMeta = {
  /** 会话标题；为空时按「新对话」显示。 */
  title: string
  /** 导出时间原文（如 2026-12-13 10:20），用于会话 createdAt。 */
  exportedAt?: string
  model?: string
  /** 头部声明的消息总条数（如 共 2044 条）。 */
  total?: number
  /** 交接包文件：导入时全文作为新会话的首条 user 消息。 */
  isHandoff: boolean
}

export type ImportedDoc = {
  meta: ImportedMeta
  turns: ImportedTurn[]
  /** 因空内容且无附件而被丢弃的条数。 */
  skippedTurns: number
}
