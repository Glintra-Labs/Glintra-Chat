import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = await vi.hoisted(async () => {
  const mod = await import('../src/services/chat/db.js')
  return {
    loadSessionSummaries: vi.fn(),
    loadSession: vi.fn(),
    addStagingSessions: vi.fn(),
    saveStagingFiles: vi.fn(),
    ...Object.fromEntries(Object.keys(mod).map((key) => [key, vi.fn()])),
  }
})

vi.mock('../src/services/chat/db.js', () => db)

import { writeTextImport, parseTextDoc } from '../src/services/chat/history/importText.js'
import { BackupError } from '../src/services/chat/history/errors.js'
import { docToSession } from '../src/services/chat/history/docSession.js'
import type { ImportedDoc } from '../src/services/chat/history/importDoc.js'

const doc: ImportedDoc = {
  meta: { title: '小D', isHandoff: false },
  turns: [
    { role: 'user', content: '就是我之前的对话，请继承他', attachments: [] },
    { role: 'assistant', content: '好的。', attachments: [] },
  ],
  skippedTurns: 0,
}

const mdText = [
  '# 小D',
  '',
  '**我**',
  '',
  '就是我之前的对话，请继承他',
  '',
  '---',
  '**AI**',
  '',
  '好的。',
].join('\n')

beforeEach(() => {
  vi.clearAllMocks()
})

describe('writeTextImport（替换模式）', () => {
  it('写入 1 个会话并返回消息统计', async () => {
    db.loadSessionSummaries.mockResolvedValue([])
    const result = await writeTextImport(mdText, 'md', 'replace')
    expect(result).toMatchObject({ sessions: 1, messages: 2, skipped: 0, duplicate: false })
    expect(db.addStagingSessions).toHaveBeenCalledTimes(1)
  })

  it('进度回调单调推进且终点等于 total', async () => {
    db.loadSessionSummaries.mockResolvedValue([])
    const seen: Array<[number, number]> = []
    await writeTextImport(mdText, 'md', 'replace', (processed, total) =>
      seen.push([processed, total])
    )
    expect(seen.length).toBeGreaterThanOrEqual(2)
    const last = seen.at(-1)
    expect(last).toBeDefined()
    if (last) {
      expect(last[0]).toBe(last[1])
    }
    for (let index = 1; index < seen.length; index += 1) {
      expect(seen[index][0]).toBeGreaterThanOrEqual(seen[index - 1][0])
    }
  })

  it('空文本报错且不写暂存', async () => {
    db.loadSessionSummaries.mockResolvedValue([])
    await expect(writeTextImport('', 'md', 'replace')).rejects.toThrowError(BackupError)
    expect(db.addStagingSessions).not.toHaveBeenCalled()
  })
})

describe('writeTextImport（合并模式）', () => {
  it('现有会话复制进暂存，新会话追加，不重复时 sessions=1', async () => {
    const existing = docToSession(
      {
        meta: { title: '旧会话', isHandoff: false },
        turns: [{ role: 'user', content: '旧问题', attachments: [] }],
        skippedTurns: 0,
      },
      0
    )
    db.loadSessionSummaries.mockResolvedValue([
      { id: existing.id, title: existing.title, createdAt: 0, updatedAt: 0 },
    ])
    db.loadSession.mockResolvedValue(existing)
    const result = await writeTextImport(mdText, 'md', 'merge')
    expect(result).toMatchObject({ sessions: 1, messages: 2, skipped: 0, duplicate: false })
    // 第一次写入现有会话，第二次写入新会话
    expect(db.addStagingSessions).toHaveBeenCalledTimes(2)
  })

  it('去重命中（相同标题 + 相同首条内容）时跳过，duplicate=true', async () => {
    const existing = docToSession(doc, 0)
    db.loadSessionSummaries.mockResolvedValue([
      { id: existing.id, title: existing.title, createdAt: 0, updatedAt: 0 },
    ])
    db.loadSession.mockResolvedValue(existing)
    const result = await writeTextImport(mdText, 'md', 'merge')
    // 去重跳过：没有写入任何消息，统计全部为 0
    expect(result).toMatchObject({ sessions: 0, messages: 0, skipped: 1, duplicate: true })
    // 只写入了现有会话（空批次与真实 db 行为一致：忽略），新会话被跳过
    const nonEmptyBatches = db.addStagingSessions.mock.calls.filter(
      (call) => (call[0] as unknown[]).length > 0
    )
    expect(nonEmptyBatches.length).toBe(1)
  })

  it('合并失败（读取现有会话抛错）时整体回滚：不写任何新会话', async () => {
    db.loadSessionSummaries.mockRejectedValue(new Error('storage down'))
    await expect(writeTextImport(mdText, 'md', 'merge')).rejects.toThrow('storage down')
    expect(db.addStagingSessions).not.toHaveBeenCalled()
  })
})

describe('parseTextDoc', () => {
  it('小文件在主线程解析 md / json', async () => {
    const md = await parseTextDoc(mdText, 'md')
    expect(md.turns.length).toBe(2)
    const json = await parseTextDoc(
      JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] }),
      'json'
    )
    expect(json.turns.length).toBe(1)
  })

  it('超过 5MB 的文件走 Worker 解析', async () => {
    // Node 环境没有浏览器 Worker，注入最小替身验证分发逻辑。
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null
      onerror: (() => void) | null = null
      terminated = false
      postMessage(event: { text: string; kind: 'md' | 'json' }) {
        queueMicrotask(async () => {
          const { parseChatboxMd } = await import('../src/services/chat/history/chatboxMd.js')
          const doc = event.kind === 'json' ? null : parseChatboxMd(event.text)
          this.onmessage?.({ data: { ok: true, doc } })
        })
      }
      terminate() {
        this.terminated = true
      }
    }
    vi.stubGlobal('Worker', FakeWorker)
    try {
      const big = `**我**\n\n${'x'.repeat(5 * 1024 * 1024 + 1)}`
      const doc = await parseTextDoc(big, 'md')
      expect(doc.meta.title).toBe('')
      expect(doc.turns.length).toBe(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('Worker 报错时还原为 BackupError', async () => {
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null
      onerror: (() => void) | null = null
      postMessage() {
        queueMicrotask(() => {
          this.onmessage?.({
            data: { ok: false, error: { name: 'BackupError', key: 'importEmptyFile' } },
          })
        })
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', FakeWorker)
    try {
      await expect(parseTextDoc('x'.repeat(5 * 1024 * 1024 + 1), 'md')).rejects.toThrowError(
        BackupError
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('Worker 自身出错时按解析失败报错', async () => {
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null
      onerror: (() => void) | null = null
      postMessage() {
        queueMicrotask(() => {
          this.onerror?.()
        })
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', FakeWorker)
    try {
      await expect(parseTextDoc('x'.repeat(5 * 1024 * 1024 + 1), 'md')).rejects.toThrowError(
        BackupError
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('writeTextImport（合并模式，读取边界）', () => {
  it('列表里的会话读取失败（返回 undefined）时跳过，不写新会话之外的记录', async () => {
    db.loadSessionSummaries.mockResolvedValue([
      { id: 'missing', title: 'x', createdAt: 0, updatedAt: 0 },
    ])
    db.loadSession.mockResolvedValue(undefined)
    const result = await writeTextImport(mdText, 'md', 'merge')
    expect(result.sessions).toBe(1)
    // 现有会话读取失败时只写入新会话（空批次与真实 db 行为一致：忽略）
    const nonEmptyBatches = db.addStagingSessions.mock.calls.filter(
      (call) => (call[0] as unknown[]).length > 0
    )
    expect(nonEmptyBatches.length).toBe(1)
  })
})
