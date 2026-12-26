import { describe, expect, it } from 'vitest'
import {
  buildHandoffDoc,
  collectRounds,
  takeLastRounds,
} from '../src/services/chat/history/handoff.js'

describe('buildHandoffDoc', () => {
  const rounds = [
    { role: 'user' as const, content: '就是我之前的对话，请继承他' },
    { role: 'assistant' as const, content: '兄弟，我回来了。' },
    { role: 'user' as const, content: '现在早上了' },
    { role: 'assistant' as const, content: '早，今天想聊啥？' },
  ]

  it('首行固定为 # 交接包，导入端据此识别', () => {
    const doc = buildHandoffDoc('', rounds, new Date('2026-12-13T16:20:00'))
    expect(doc.startsWith('# 交接包')).toBe(true)
  })

  it('包含全部对话原文（不止最近几轮），user 为「我」、assistant 为「AI」', () => {
    const doc = buildHandoffDoc('', rounds, new Date('2026-12-13T16:20:00'))
    expect(doc).toContain('导出于 2026-12-13 16:20')
    expect(doc).toContain('共 4 轮原文')
    expect(doc).toContain('**我**')
    expect(doc).toContain('就是我之前的对话，请继承他')
    expect(doc).toContain('**AI**')
    expect(doc).toContain('兄弟，我回来了。')
    // 第 4 轮也在（全部导出，不是最近 5 轮切片）
    expect(doc).toContain('现在早上了')
    expect(doc).toContain('早，今天想聊啥？')
  })

  it('人设作为首条 user 消息写入（【人物提示词人设】标记）', () => {
    const doc = buildHandoffDoc('你是小D，用户的兄弟', rounds, new Date('2026-12-13T16:20:00'))
    const personaIndex = doc.indexOf('【人物提示词人设】')
    const firstMessageIndex = doc.indexOf('就是我之前的对话')
    expect(personaIndex).toBeGreaterThan(-1)
    expect(personaIndex).toBeLessThan(firstMessageIndex)
    expect(doc).toContain('你是小D，用户的兄弟')
  })

  it('人设为空时不写人设块', () => {
    const doc = buildHandoffDoc('   ', rounds, new Date('2026-12-13T16:20:00'))
    expect(doc).not.toContain('【人物提示词人设】')
  })

  it('生成的文档可被 Chatbox 解析器完整恢复（人设+全部消息）', async () => {
    const { parseChatboxMd } = await import('../src/services/chat/history/chatboxMd.js')
    const doc = buildHandoffDoc('你是小D', rounds, new Date('2026-12-13T16:20:00'))
    const parsed = parseChatboxMd(doc)
    expect(parsed.meta.isHandoff).toBe(true)
    expect(parsed.turns.length).toBe(5)
    expect(parsed.turns[0].role).toBe('user')
    expect(parsed.turns[0].content).toContain('【人物提示词人设】')
    expect(parsed.turns[1].content).toBe('就是我之前的对话，请继承他')
    expect(parsed.turns.at(-1)?.content).toBe('早，今天想聊啥？')
  })
})

describe('collectRounds', () => {
  it('保留全部非空轮次', () => {
    const rounds = collectRounds([
      { role: 'user' as const, content: '你好' },
      { role: 'assistant' as const, content: '你好！' },
      { role: 'user' as const, content: '   ' },
      { role: 'assistant' as const, content: '结尾' },
    ])
    expect(rounds.length).toBe(3)
    expect(rounds.map((round) => round.content)).toEqual(['你好', '你好！', '结尾'])
  })

  it('空列表返回空', () => {
    expect(collectRounds([])).toEqual([])
  })
})

describe('takeLastRounds', () => {
  const turns = Array.from({ length: 6 }, (_, index) => [
    { role: 'user' as const, content: `u${index}` },
    { role: 'assistant' as const, content: `a${index}` },
  ]).flat()

  it('取最后 N 轮（整对）', () => {
    const rounds = takeLastRounds(turns, 2)
    expect(rounds.map((round) => round.content)).toEqual(['u4', 'a4', 'u5', 'a5'])
  })

  it('末轮只有提问时也保留（不丢未完成的最后一问）', () => {
    const rounds = takeLastRounds([...turns, { role: 'user' as const, content: 'u6' }], 2)
    expect(rounds.map((round) => round.content)).toEqual(['u5', 'a5', 'u6'])
  })

  it('轮数不足时返回全部', () => {
    expect(takeLastRounds(turns, 100).length).toBe(turns.length)
  })

  it('空列表返回空', () => {
    expect(takeLastRounds([], 5)).toEqual([])
  })
})
