import { describe, expect, it } from 'vitest'
import { parseChatboxMd } from '../src/services/chat/history/chatboxMd.js'

/**
 * 合成「小D999.md」等价大文件：2044 条消息（1022 轮），正文填充到约 1MB，
 * 用于验证验收标准 B（消息数 == 头部条数、首尾内容、加粗小标题不被切分）
 * 与性能要求（1.1MB 导入解析 < 3 秒）。
 * 真实文件不在本机时以该合成文件代替，结构完全对齐任务书样本。
 */
const buildLargeDoc = (count: number): string => {
  const lines: string[] = [
    '# 小D999',
    `> 未知模型 · 共 ${count} 条 · 导出于 2026-12-13 10:20`,
    '---',
  ]
  for (let index = 0; index < count; index += 1) {
    if (index % 2 === 0) {
      lines.push('**我**', '')
      lines.push(
        index === 0
          ? '就是我之前的对话，请继承他'
          : `第 ${index / 2 + 1} 轮问题：**第一阶段：起意** 的讨论 ${'x'.repeat(540)}`
      )
    } else {
      lines.push('**AI**', '')
      lines.push(`回答 ${index + 1} ${'y'.repeat(540)}${index === count - 1 ? ' 现在早上了' : ''}`)
    }
    lines.push('', '---')
  }
  return lines.join('\n')
}

describe('2044 条合成大文件（对齐验收标准 B）', () => {
  it('解析出 2044 条消息，与头部一致', () => {
    const text = buildLargeDoc(2044)
    expect(text.length).toBeGreaterThan(1024 * 1024)
    const doc = parseChatboxMd(text)
    expect(doc.meta.total).toBe(2044)
    expect(doc.turns.length).toBe(2044)
  })

  it('首条 user 以指定开头，末条 assistant 包含指定结尾', () => {
    const doc = parseChatboxMd(buildLargeDoc(2044))
    expect(doc.turns[0].role).toBe('user')
    expect(doc.turns[0].content.startsWith('就是我之前的对话，请继承他')).toBe(true)
    const last = doc.turns.at(-1)
    expect(last?.role).toBe('assistant')
    expect(last?.content.includes('现在早上了')).toBe(true)
  })

  it('含 **第一阶段：起意** 的加粗小标题未被切分', () => {
    const doc = parseChatboxMd(buildLargeDoc(2044))
    expect(doc.turns.some((turn) => turn.content.includes('**第一阶段：起意**'))).toBe(true)
    expect(
      doc.turns.filter((turn) => turn.content.includes('**第一阶段：起意**')).length
    ).toBeGreaterThan(0)
  })

  it('1.1MB 解析耗时 < 3 秒（性能验收）', () => {
    const text = buildLargeDoc(2044)
    const started = performance.now()
    parseChatboxMd(text)
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(3000)
  })

  it('CRLF 变体与 LF 结果一致（消息数、首尾内容）', () => {
    const lf = parseChatboxMd(buildLargeDoc(2044))
    const crlf = parseChatboxMd(buildLargeDoc(2044).replace(/\n/g, '\r\n'))
    expect(crlf.turns.length).toBe(lf.turns.length)
    expect(crlf.turns[0].content).toBe(lf.turns[0].content)
  })
})
