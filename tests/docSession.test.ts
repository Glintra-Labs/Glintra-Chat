import { describe, expect, it } from 'vitest'
import {
  docToSession,
  firstMessageText,
  importKeyOf,
  parseExportedTime,
  sessionKeyOf,
} from '../src/services/chat/history/docSession.js'
import type { ImportedDoc } from '../src/services/chat/history/importDoc.js'

const doc: ImportedDoc = {
  meta: { title: '小D', exportedAt: '2026-12-13 10:20', isHandoff: false },
  turns: [
    { role: 'user', content: '就是我之前的对话，请继承他', attachments: [] },
    {
      role: 'assistant',
      content: '好的。',
      attachments: [{ name: 'photo.png', sizeBytes: 1024, available: false }],
    },
  ],
  skippedTurns: 0,
}

describe('docToSession', () => {
  it('构建线性单分支会话，根为提问', () => {
    const session = docToSession(doc, 0)
    expect(session.title).toBe('小D')
    expect(session.rootMessageId).toBe(session.messages[0].id)
    expect(session.messages[0].parentId).toBeNull()
    expect(session.messages[0].selectedChildId).toBe(session.messages[1].id)
    expect(session.messages[1].parentId).toBe(session.messages[0].id)
  })

  it('assistant 回复 prefix=false、status=done、model=null（不可续写）', () => {
    const session = docToSession(doc, 0)
    const assistant = session.messages[1]
    if (assistant.role !== 'assistant') {
      expect.unreachable()
    }
    expect(assistant.prefix).toBe(false)
    expect(assistant.status).toBe('done')
    expect(assistant.model).toBeNull()
    expect(assistant.blocks).toEqual([{ type: 'text', text: '好的。' }])
  })

  it('user 附件映射为无原件的 FileAttachment（isImage、serverId null）', () => {
    const session = docToSession(doc, 0)
    const user = session.messages[0]
    if (user.role !== 'user') {
      expect.unreachable()
    }
    expect(user.files.length).toBe(0)
    const withAttachments = docToSession(
      {
        ...doc,
        turns: [
          {
            role: 'user',
            content: '看这张图',
            attachments: [{ name: 'photo.png', sizeBytes: 1024, available: false }],
          },
        ],
      },
      0
    )
    const files = (withAttachments.messages[0] as { files: unknown[] }).files
    expect(files.length).toBe(1)
  })

  it('导出时间作为会话创建时间', () => {
    const session = docToSession(doc, 0)
    expect(session.createdAt).toBe(new Date('2026-12-13T10:20').getTime())
  })
})

describe('parseExportedTime', () => {
  it('解析「2026-12-13 10:20」', () => {
    expect(parseExportedTime('2026-12-13 10:20', 123)).toBe(new Date('2026-12-13T10:20').getTime())
  })
  it('非法时间回退 fallback', () => {
    expect(parseExportedTime('不是时间', 123)).toBe(123)
    expect(parseExportedTime(undefined, 123)).toBe(123)
  })
})

describe('importKeyOf / sessionKeyOf', () => {
  it('相同标题与首条内容产生相同 key', async () => {
    const a = await importKeyOf('小D', '你好')
    const b = await importKeyOf('小D', '你好')
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
  })

  it('标题或首条内容不同则 key 不同', async () => {
    const base = await importKeyOf('小D', '你好')
    expect(await importKeyOf('小E', '你好')).not.toBe(base)
    expect(await importKeyOf('小D', '你好吗')).not.toBe(base)
  })

  it('sessionKeyOf 取会话首条消息正文', async () => {
    const session = docToSession(doc, 0)
    expect(await sessionKeyOf(session)).toBe(await importKeyOf('小D', '就是我之前的对话，请继承他'))
  })
})

describe('firstMessageText', () => {
  it('取首条 user 正文', () => {
    const session = docToSession(doc, 0)
    expect(firstMessageText(session)).toBe('就是我之前的对话，请继承他')
  })

  it('首条是 assistant 时取文本块', () => {
    const assistantFirst = docToSession(
      {
        meta: { title: 'x', isHandoff: false },
        turns: [{ role: 'assistant', content: '我先说' }],
        skippedTurns: 0,
      },
      0
    )
    expect(firstMessageText(assistantFirst)).toBe('我先说')
  })
})
