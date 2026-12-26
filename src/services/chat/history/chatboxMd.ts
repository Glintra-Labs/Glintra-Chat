import type { ImportedAttachment, ImportedDoc, ImportedMeta, ImportedTurn } from './importDoc.js'

/**
 * Chatbox Markdown 导出解析器（纯函数，可单测，Worker 里同样可用）。
 *
 * 输入结构（Chatbox 导出的 .md）：
 *   # 小D
 *   > 未知模型 · 共 2044 条 · 导出于 2026-12-13 10:20
 *   > 仅含当前分支、当前选中版本的正文，不含思考内容
 *   ---
 *   **我**
 *
 *   正文……
 *
 *   ---
 *   **AI**
 *
 *   正文……
 *
 *   ---
 *
 * 设计约束（真机踩过的边界）：
 * - 说话人只认整行 `**我**` / `**AI**` 白名单，正文里的整行加粗小标题
 *   （如 `**第一阶段：起意**`）**严禁**用 `^\*\*.+\*\*$` 泛匹配切分；
 * - 正文内部的 `---` / `***` 属于内容，只清块首块尾；
 * - 图片占位行抽进 attachments（无原件，available 恒为 false），正文不残留；
 * - 循环结束后必须再 flush 一次，最后一条消息没有结尾 `---`；
 * - MD 不含分支 / 思考 / 时间戳 / 图片数据，全部置空，UI 不得报错。
 */

const SPEAKER = /^\*\*(我|AI)\*\*\s*$/
const IMAGE_ATT = /^>\s*🖼\s*图片附件：(.+?)（(.+?)）\s*$/
const SEPARATOR = /^---\s*$/
const META = /^>\s*(.+)$/
const HEADING = /^#\s*(.*)$/

const emptyMeta = (): ImportedMeta => ({ title: '', isHandoff: false })

/** 把「1.2 MB」这类可读大小解析为字节数；无法解析时返回 0。 */
export const parseReadableSize = (text: string): number => {
  const match = /^\s*([\d.]+)\s*(B|KB|MB|GB)\s*$/i.exec(text)
  if (!match) {
    return 0
  }
  const units: Record<string, number> = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 }
  return Math.round(Number(match[1]) * units[match[2].toUpperCase()])
}

const parseImageAttachment = (line: string): ImportedAttachment | null => {
  const match = IMAGE_ATT.exec(line)
  if (!match) {
    return null
  }
  // 真实导出里括号内不一定是可读大小，常见「960×1600，正文导出版不含图片数据」；
  // 解析不到字节数时按 0 记录，但图片占位行仍必须抽出 attachments、正文不残留。
  return { name: match[1].trim(), sizeBytes: parseReadableSize(match[2]), available: false }
}

/** 解析「未知模型 · 共 2044 条 · 导出于 2026-12-13 10:20」中的元信息。 */
const mergeMetaLine = (meta: ImportedMeta, line: string): void => {
  const match = META.exec(line)
  if (!match) {
    return
  }
  for (const segment of match[1].split('·').map((part) => part.trim())) {
    const total = /^共\s*(\d+)\s*条$/.exec(segment)
    const exportedAt = /^导出于\s*(.+)$/.exec(segment)
    if (total) {
      meta.total = Number(total[1])
    } else if (exportedAt) {
      meta.exportedAt = exportedAt[1].trim()
    } else if (segment && /模型/.test(segment)) {
      meta.model = segment
    }
  }
}

const isBlank = (line: string) => line.trim() === ''
const isSeparator = (line: string) => SEPARATOR.test(line)

/**
 * 按行切分 Chatbox 导出文本。
 * 换行统一为 \n（CRLF 与 LF 结果一致）；块首尾的 `---` 与空行丢弃，中间保留。
 *
 * 空块处理：说话人后没有任何正文与附件是**真实的空回复**（导出文件里存在，头部条数
 * 包含它们），必须保留才能与「共 N 条」一致；连续 `---` 只会出现在块首尾，
 * 被上面的首尾清理吃掉，不会产生额外空消息。
 */
export const parseChatboxMd = (text: string): ImportedDoc => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const meta = emptyMeta()
  const turns: ImportedTurn[] = []

  let current: { role: 'user' | 'assistant'; lines: string[] } | null = null

  const flush = () => {
    if (!current) {
      return
    }
    const block = [...current.lines]
    // 只清块首块尾的分隔符与空行；正文内部的分隔符属于内容。
    while (block.length > 0 && (isBlank(block[0]) || isSeparator(block[0]))) {
      block.shift()
    }
    const last = () => block[block.length - 1]
    while (block.length > 0 && (isBlank(last()) || isSeparator(last()))) {
      block.pop()
    }
    const attachments: ImportedAttachment[] = []
    const content: string[] = []
    for (const line of block) {
      const attachment = parseImageAttachment(line)
      if (attachment) {
        attachments.push(attachment)
      } else {
        content.push(line)
      }
    }
    const body = content.join('\n').trim()
    const role = current.role
    current = null
    turns.push({ role, content: body, attachments })
  }

  for (const line of lines) {
    const speaker = SPEAKER.exec(line)
    if (speaker) {
      // 出现说话人即结束上一块并开始新块（白名单之外的加粗行不会命中）。
      flush()
      current = { role: speaker[1] === '我' ? 'user' : 'assistant', lines: [] }
      continue
    }
    if (!current) {
      // 首个说话人之前的头部：标题与元信息。
      const heading = HEADING.exec(line)
      if (heading) {
        if (!meta.title) {
          meta.title = heading[1].trim()
        }
      } else if (isSeparator(line) || isBlank(line)) {
        // 头部中的 `---` 与空行不属于内容。
      } else if (META.test(line)) {
        mergeMetaLine(meta, line)
      }
      continue
    }
    current.lines.push(line)
  }
  // 最后一条消息没有结尾 `---`，循环结束后必须再 flush 一次。
  flush()

  if (meta.title === '交接包') {
    meta.isHandoff = true
  }
  return { meta, turns, skippedTurns: 0 }
}
