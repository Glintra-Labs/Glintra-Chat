import type { Session } from '../types.js'
import { parseChatboxMd } from './chatboxMd.js'
import { docToSession } from './docSession.js'
import { BackupError } from './errors.js'
import type { ImportProgressCallback } from './importText.js'
import { readArchive, readEntry } from './zipReader.js'

/**
 * SimpleChat（Orbit Chat）导出 ZIP 适配器。
 *
 * 归档结构：
 *   manifest.json           {"format":"simplechat-archive","version":1,"documents":880,...}
 *   backup.json             完整备份（本模板里可达数百 MB，导入时跳过不解析）
 *   markdown/0001-标题.md   每个文件一个会话，格式与 Chatbox 导出完全相同
 *
 * 导入策略：逐个解析 markdown/*.md（复用 Chatbox MD 适配器），每个文件转成一个会话；
 * backup.json 等大条目直接跳过（不消费数据流，零解压）。
 */

const MANIFEST_PATH = 'manifest.json'
const MARKDOWN_PREFIX = 'markdown/'
const SIMPLECHAT_FORMAT = 'simplechat-archive'

type Manifest = {
  format?: string
  documents?: number
}

export type SimpleChatArchive = {
  sessions: Session[]
  /** markdown 文件存在但没有任何消息的会话数。 */
  skippedSessions: number
  /** manifest 声明或实际扫描到的文档数。 */
  documents: number
}

/** 读取 ZIP 首个条目判断是否 SimpleChat 导出（只在格式识别阶段调用一次）。 */
export const detectSimpleChatArchive = async (file: File): Promise<boolean> => {
  for await (const entry of readArchive(file)) {
    if (entry.path !== MANIFEST_PATH) {
      return false
    }
    try {
      const manifest = JSON.parse(await (await readEntry(entry)).text()) as Manifest
      return manifest.format === SIMPLECHAT_FORMAT
    } catch {
      return false
    }
  }
  return false
}

/**
 * 解析归档内全部 markdown/*.md。
 * 只消费 markdown 条目的数据流，backup.json 等条目直接跳过（ZIP 顺序迭代不需要解压）。
 */
export const parseSimpleChatArchive = async (
  file: File,
  onProgress?: ImportProgressCallback
): Promise<SimpleChatArchive> => {
  const sessions: Session[] = []
  const now = Date.now()
  let documents = 0
  let processed = 0
  let skippedSessions = 0
  let manifestSeen = false

  for await (const entry of readArchive(file)) {
    if (entry.path === MANIFEST_PATH) {
      let manifest: Manifest
      try {
        manifest = JSON.parse(await (await readEntry(entry)).text()) as Manifest
      } catch {
        throw new BackupError('importUnsupportedFormat')
      }
      if (manifest.format !== SIMPLECHAT_FORMAT) {
        throw new BackupError('importUnsupportedFormat')
      }
      documents = typeof manifest.documents === 'number' ? manifest.documents : 0
      manifestSeen = true
      continue
    }
    if (!entry.path.startsWith(MARKDOWN_PREFIX) || !entry.path.endsWith('.md')) {
      continue
    }
    const doc = parseChatboxMd(await (await readEntry(entry)).text())
    const session = docToSession(doc, now)
    if (session.messages.length === 0) {
      skippedSessions += 1
    } else {
      // 归档内文件按时间顺序排列（0001 最旧），但每个文件的导出时间相同，
      // 直接用 now 会让列表排序退化成随机顺序。这里按处理顺序给 updatedAt
      // 一个递增的偏移：序号越靠后（越新的对话）updatedAt 越新，
      // 列表「最新对话在最上面」。（documents 未知时用 processed 兜底。）
      const total = documents > 0 ? documents : 1
      session.updatedAt = now - total + processed + 1
      sessions.push(session)
    }
    processed += 1
    onProgress?.(processed, documents > 0 ? documents : processed)
  }

  if (!manifestSeen) {
    throw new BackupError('importUnsupportedFormat')
  }
  return { sessions, skippedSessions, documents: documents || processed }
}
