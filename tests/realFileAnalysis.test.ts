import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseChatboxMd } from '../src/services/chat/history/chatboxMd.js'

/**
 * 真实 Chatbox 导出文件（用户提供，2026-12-13 导出）：
 * - 2.2MB / 23185 行 / 头部声明共 2102 条
 * - 图片占位行格式「（960×1600，正文导出版不含图片数据）」，不是可读字节数
 * - 正文含大量整行加粗小标题与 *** 水平线
 */
const REAL_PATH = new URL('./fixtures/chatbox-real.md', import.meta.url)
const realText = readFileSync(REAL_PATH, 'utf8')

describe('真实 Chatbox 导出文件（用户「小D（副本 2）.md」）', () => {
  it('消息数与头部「共 N 条」一致，且全部为有效说话人切分', () => {
    const doc = parseChatboxMd(realText)
    expect(doc.meta.title).toBe('小D（副本 2）')
    expect(doc.meta.total).toBe(2102)
    expect(doc.turns.length).toBe(2102)
    // 空内容且无附件的只允许是真实存在的空 AI 回复（21 条，头部条数包含它们）
    const emptyReplies = doc.turns.filter(
      (turn) => turn.content === '' && turn.attachments.length === 0
    )
    expect(emptyReplies.length).toBe(21)
    expect(emptyReplies.every((turn) => turn.role === 'assistant')).toBe(true)
    console.log(
      '首条:', JSON.stringify(doc.turns[0]).slice(0, 120),
      '末条:', JSON.stringify(doc.turns.at(-1)).slice(0, 120),
      '空AI回复:', emptyReplies.length,
      '图片附件总数:', doc.turns.reduce((sum, turn) => sum + turn.attachments.length, 0)
    )
  })

  it('首条 user 是「就是我之前的对话，请继承他」', () => {
    const doc = parseChatboxMd(realText)
    expect(doc.turns[0].role).toBe('user')
    expect(doc.turns[0].content.startsWith('就是我之前的对话，请继承他')).toBe(true)
  })

  it('末条消息是 assistant 且正文完整（无结尾 --- 不丢）', () => {
    const doc = parseChatboxMd(realText)
    const last = doc.turns.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content.length ?? 0).toBeGreaterThan(100)
  })

  it('正文中的整行加粗小标题（**第一阶段：起意**）不被切分', () => {
    const doc = parseChatboxMd(realText)
    const withSubtitle = doc.turns.filter((turn) => turn.content.includes('**第一阶段：起意**'))
    expect(withSubtitle.length).toBe(1)
    // 统计全文件命中数，确认没有被拆成多个消息
    expect(doc.turns.length).toBe(2102)
  })

  it('图片占位行全部进 attachments，正文不残留「图片附件」字样', () => {
    const doc = parseChatboxMd(realText)
    const attachments = doc.turns.flatMap((turn) => turn.attachments)
    expect(attachments.length).toBe(151)
    expect(attachments.every((item) => item.name.length > 0)).toBe(true)
    expect(doc.turns.some((turn) => turn.content.includes('图片附件'))).toBe(false)
    // 尺寸格式「960×1600，正文导出版不含图片数据」解析不到字节数时记 0
    console.log('附件示例:', JSON.stringify(attachments[0]))
  })

  it('未出现重复的 --- 空消息', () => {
    const doc = parseChatboxMd(realText)
    expect(doc.skippedTurns).toBe(0)
    // 空块不能由连续 --- 产生：空 user 消息只允许是「只发图片、无文字」的情况（有附件）
    expect(
      doc.turns.some(
        (turn) => turn.role === 'user' && turn.content === '' && turn.attachments.length === 0
      )
    ).toBe(false)
  })

  it('2.2MB 解析耗时 < 3 秒', () => {
    const started = performance.now()
    parseChatboxMd(realText)
    const elapsed = performance.now() - started
    console.log('解析耗时(ms):', Math.round(elapsed))
    expect(elapsed).toBeLessThan(3000)
  })
})
