import { formatDate } from '../../utils/format.js'
import * as db from './db.js'
import type { ImportProgressCallback, ImportResult } from './history/importText.js'
import type { ImportMode } from './history/importText.js'
import { replaceHistory, useChatStore } from './store.js'
import type { Session } from './types.js'

export { BackupError } from './history/errors.js'
export type { ImportMode, ImportResult } from './history/importText.js'

// 导入、导出与全部删除串行处理，避免读取归档时数据被清空或两个替换事务交错。
let backupQueue: Promise<unknown> = Promise.resolve()

const enqueueBackup = <T>(run: () => Promise<T>): Promise<T> => {
  const task = backupQueue.then(run)
  backupQueue = task.catch(() => {})
  return task
}

const backupFileName = (date: Date) => `deepseek_data-${formatDate(date)}.zip`

/** 导出为历史会话导出格式的 ZIP，可再次导入。 */
export const exportHistory = (): Promise<{ name: string; blob: Blob }> =>
  enqueueBackup(async () => {
    // 列表和已加载内容保留导出开始时的快照；未打开的会话逐条读取，不填满详情缓存。
    const { sessions, sessionCache } = useChatStore.getState()
    async function* readSessions(): AsyncGenerator<Session> {
      for (const summary of sessions) {
        const session = Object.hasOwn(sessionCache, summary.id)
          ? sessionCache[summary.id]
          : await db.loadSession(summary.id)
        if (!session) {
          throw new Error(`History session disappeared during export: ${summary.id}`)
        }
        // 详情读取期间可能重命名，归档标题与开始时的列表保持一致。
        yield { ...session, ...summary }
      }
    }
    const { exportArchive } = await import('./history/exportArchive.js')
    const now = new Date()
    const blob = await exportArchive(readSessions())
    return { name: backupFileName(now), blob }
  })

/**
 * 导入格式分发器（P0-1）：.zip 走原归档逻辑（一字不改）；
 * .md / .markdown 走 Chatbox Markdown 适配器；.json 走通用 JSON 适配器；
 * 其余扩展名报错并列出支持格式。无扩展名时按魔数识别 zip / json。
 */
const importKindOf = async (file: File): Promise<'zip' | 'md' | 'json'> => {
  const name = file.name.toLowerCase()
  if (name.endsWith('.zip')) {
    return 'zip'
  }
  if (name.endsWith('.md') || name.endsWith('.markdown')) {
    return 'md'
  }
  if (name.endsWith('.json')) {
    return 'json'
  }
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  if (header[0] === 0x50 && header[1] === 0x4b) {
    return 'zip'
  }
  const first = String.fromCharCode(...header).trimStart()
  if (first.startsWith('{') || first.startsWith('[')) {
    return 'json'
  }
  const { BackupError } = await import('./history/errors.js')
  throw new BackupError('importUnsupportedFormat')
}

/**
 * 导入入口：先检查文件格式，通过后停止生成并写入暂存，成功才原子替换
 * （replace 模式）或追加（merge 模式，重复会话跳过）。失败时正式数据整体回滚。
 */
export const importHistory = (
  file: File,
  mode: ImportMode = 'replace',
  onProgress?: ImportProgressCallback
): Promise<ImportResult> =>
  enqueueBackup(async () => {
    const kind = await importKindOf(file)
    if (kind === 'zip') {
      // SimpleChat / Orbit Chat 归档：markdown/*.md 每个文件一个会话（格式同 Chatbox）
      const { detectSimpleChatArchive, parseSimpleChatArchive } =
        await import('./history/importSimpleChat.js')
      if (await detectSimpleChatArchive(file)) {
        const { stageSessions } = await import('./history/importText.js')
        return replaceHistory(async () => {
          let documents = 0
          const parsed = await parseSimpleChatArchive(file, (processed, total) => {
            documents = total
            onProgress?.(processed, Math.max(total * 2, processed))
          })
          if (parsed.sessions.length === 0) {
            const { fail } = await import('./history/errors.js')
            fail('importNoMessages')
          }
          const result = await stageSessions(parsed.sessions, mode, (processed, total) =>
            onProgress?.(documents + processed, documents + total)
          )
          return { ...result, skipped: result.skipped + parsed.skippedSessions }
        })
      }
      const { checkArchiveFormat, importArchive } = await import('./history/importArchive.js')
      await checkArchiveFormat(file)
      // ZIP 原逻辑一字不改：覆盖导入，进度按会话数。
      const count = await replaceHistory(() => importArchive(file, onProgress))
      return { sessions: count, skipped: 0, duplicate: false }
    }
    const { writeTextImport } = await import('./history/importText.js')
    const text = await file.text()
    return replaceHistory(() => writeTextImport(text, kind, mode, onProgress))
  })

/** 确认删除后调用：以空历史原子替换全部本地会话与附件，保留 API Key 和其他设置。 */
export const clearHistory = (): Promise<void> =>
  enqueueBackup(async () => {
    await replaceHistory(async () => {})
  })
