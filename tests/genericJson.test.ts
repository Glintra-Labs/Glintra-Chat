import { describe, expect, it, vi } from 'vitest'
import { parseGenericJson } from '../src/services/chat/history/genericJson.js'
import { BackupError } from '../src/services/chat/history/errors.js'

const valid = JSON.stringify(
  {
    title: '小D',
    exported_at: '2026-12-13 10:20',
    source: 'chatbox-md',
    messages: [
      { role: 'user', content: '就是我之前的对话，请继承他', attachments: [] },
      {
        role: 'assistant',
        content: '好的。',
        attachments: [{ name: 'chart.png', size: 2048, mimeType: 'image/png', isImage: true }],
      },
    ],
  },
  null,
  2
)

describe('parseGenericJson', () => {
  it('解析标准文档', () => {
    const doc = parseGenericJson(valid)
    expect(doc.meta.title).toBe('小D')
    expect(doc.meta.exportedAt).toBe('2026-12-13 10:20')
    expect(doc.meta.model).toBe('chatbox-md')
    expect(doc.turns.length).toBe(2)
    expect(doc.turns[0]).toMatchObject({ role: 'user', content: '就是我之前的对话，请继承他' })
    expect(doc.turns[1].role).toBe('assistant')
  })

  it('附件转成可用为 false 的占位附件（不还原原件）', () => {
    const doc = parseGenericJson(valid)
    expect(doc.turns[1].attachments).toEqual([
      { name: 'chart.png', sizeBytes: 2048, available: false },
    ])
  })

  it('system 消息按 user 导入，保留顺序', () => {
    const doc = parseGenericJson(
      JSON.stringify({
        messages: [
          { role: 'system', content: '你是助手' },
          { role: 'user', content: '你好' },
          { role: 'assistant', content: '你好' },
        ],
      })
    )
    expect(doc.turns.map((turn) => turn.role)).toEqual(['user', 'user', 'assistant'])
    expect(doc.turns[0].content).toBe('你是助手')
  })

  it('空内容且无附件的消息跳过', () => {
    const doc = parseGenericJson(
      JSON.stringify({
        messages: [
          { role: 'user', content: '   ', attachments: [] },
          { role: 'user', content: '有效问题' },
          { role: 'assistant', content: '回答' },
        ],
      })
    )
    expect(doc.turns.length).toBe(2)
    expect(doc.skippedTurns).toBe(1)
  })

  it('空文件明确报错', () => {
    expect(() => parseGenericJson('  \n ')).toThrowError(BackupError)
  })

  it('JSON 语法错误报错并指出行号', () => {
    const broken = ['{', '  "a": 1,', '}', ''].join('\n')
    try {
      parseGenericJson(broken)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(BackupError)
      const backup = error as BackupError
      expect(backup.key).toBe('importJsonInvalid')
      expect(backup.params?.line).toBeGreaterThanOrEqual(1)
      expect(backup.params?.reason).toBeTruthy()
    }
  })

  it('缺少 messages 数组报结构错误', () => {
    try {
      parseGenericJson('{"title": "x"}')
      expect.unreachable()
    } catch (error) {
      expect((error as BackupError).key).toBe('importJsonInvalidDoc')
    }
  })

  it('role 非法报错并指出第几条', () => {
    try {
      parseGenericJson(
        JSON.stringify({
          messages: [
            { role: 'user', content: 'a' },
            { role: 'bot', content: 'b' },
          ],
        })
      )
      expect.unreachable()
    } catch (error) {
      const backup = error as BackupError
      expect(backup.key).toBe('importJsonInvalidMessage')
      expect(backup.params?.line).toBe(2)
    }
  })

  it('content 非字符串报错', () => {
    try {
      parseGenericJson(JSON.stringify({ messages: [{ role: 'user', content: 42 }] }))
      expect.unreachable()
    } catch (error) {
      expect((error as BackupError).key).toBe('importJsonInvalidMessage')
    }
  })

  it('attachments 非数组报错', () => {
    try {
      parseGenericJson(
        JSON.stringify({ messages: [{ role: 'user', content: 'a', attachments: 'x' }] })
      )
      expect.unreachable()
    } catch (error) {
      expect((error as BackupError).key).toBe('importJsonInvalidMessage')
    }
  })

  it('附件缺少 name 报错并指出消息序号', () => {
    try {
      parseGenericJson(
        JSON.stringify({ messages: [{ role: 'user', content: 'a', attachments: [{ size: 1 }] }] })
      )
      expect.unreachable()
    } catch (error) {
      const backup = error as BackupError
      expect(backup.key).toBe('importJsonAttachmentInvalid')
      expect(backup.params?.line).toBe(1)
    }
  })

  it('顶层不是对象报结构错误', () => {
    expect(() => parseGenericJson('[1,2,3]')).toThrowError(BackupError)
  })

  it('旧格式错误消息（at position N）也能定位行号', () => {
    const spy = vi.spyOn(JSON, 'parse').mockImplementationOnce(() => {
      const error = new Error('Unexpected token in JSON at position 8')
      throw error
    })
    try {
      parseGenericJson('{\n  "a": 1,\n}')
      expect.unreachable()
    } catch (error) {
      const backup = error as BackupError
      expect(backup.key).toBe('importJsonInvalid')
      // position 8 落在第 2 行
      expect(backup.params?.line).toBe(2)
    } finally {
      spy.mockRestore()
    }
  })

  it('无法定位行号时给出原始原因', () => {
    const spy = vi.spyOn(JSON, 'parse').mockImplementationOnce(() => {
      throw new Error('boom without position')
    })
    try {
      parseGenericJson('{}')
      expect.unreachable()
    } catch (error) {
      const backup = error as BackupError
      expect(backup.key).toBe('importJsonInvalid')
      expect(backup.params?.line).toBeUndefined()
      expect(backup.params?.reason).toContain('boom')
    } finally {
      spy.mockRestore()
    }
  })
})
