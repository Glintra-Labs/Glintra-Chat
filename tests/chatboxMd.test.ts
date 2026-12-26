import { describe, expect, it } from 'vitest'
import { parseChatboxMd, parseReadableSize } from '../src/services/chat/history/chatboxMd.js'

/** 覆盖任务书样本结构 + 边界的最小样本。 */
const sample = [
  '# 小D',
  '> 未知模型 · 共 2044 条 · 导出于 2026-12-13 10:20',
  '> 仅含当前分支、当前选中版本的正文，不含思考内容',
  '---',
  '**我**',
  '',
  '就是我之前的对话，请继承他',
  '',
  '**第一阶段：起意**',
  '',
  '正文内部用 --- 分隔',
  '---',
  '正文继续',
  '',
  '---',
  '**AI**',
  '',
  '好的，我来继承。',
  '',
  '现在早上了',
].join('\n')

describe('parseChatboxMd', () => {
  it('解析头部标题、条数与导出时间', () => {
    const doc = parseChatboxMd(sample)
    expect(doc.meta.title).toBe('小D')
    expect(doc.meta.total).toBe(2044)
    expect(doc.meta.exportedAt).toBe('2026-12-13 10:20')
    expect(doc.meta.model).toBe('未知模型')
    expect(doc.meta.isHandoff).toBe(false)
  })

  it('按说话人切分 user / assistant', () => {
    const doc = parseChatboxMd(sample)
    expect(doc.turns.map((turn) => turn.role)).toEqual(['user', 'assistant'])
  })

  it('首条 user 以指定开头，末条 assistant 包含指定结尾', () => {
    const doc = parseChatboxMd(sample)
    expect(doc.turns[0].content.startsWith('就是我之前的对话，请继承他')).toBe(true)
    expect(doc.turns.at(-1)?.content.includes('现在早上了')).toBe(true)
  })

  it('整行加粗小标题（**第一阶段：起意**）不被切分成说话人', () => {
    const doc = parseChatboxMd(sample)
    expect(doc.turns.length).toBe(2)
    expect(doc.turns[0].content).toContain('**第一阶段：起意**')
  })

  it('正文内部的 --- 属于内容，只清块首块尾', () => {
    const doc = parseChatboxMd(sample)
    expect(doc.turns[0].content).toContain('正文内部用 --- 分隔')
    expect(doc.turns[0].content).toContain('正文继续')
  })

  it('空文件：解析出 0 条消息', () => {
    const doc = parseChatboxMd('')
    expect(doc.turns).toEqual([])
  })

  it('只有头部没有正文：0 条消息', () => {
    const doc = parseChatboxMd(
      ['# 小D', '> 共 2044 条 · 导出于 2026-12-13 10:20', '---'].join('\n')
    )
    expect(doc.turns).toEqual([])
  })

  it('CRLF 与 LF 解析结果一致', () => {
    const lf = parseChatboxMd(sample)
    const crlf = parseChatboxMd(sample.replace(/\n/g, '\r\n'))
    expect(crlf).toEqual(lf)
  })

  it('结尾没有 --- 时最后一条消息不丢', () => {
    const doc = parseChatboxMd(
      ['**我**', '', '问题一', '', '---', '**AI**', '', '回答一'].join('\n')
    )
    expect(doc.turns.map((turn) => turn.role)).toEqual(['user', 'assistant'])
    expect(doc.turns.at(-1)?.content).toBe('回答一')
  })

  it('连续 --- 不产生空消息', () => {
    const doc = parseChatboxMd(
      ['**我**', '', '问题', '', '---', '---', '---', '**AI**', '', '回答', '', '---', '---'].join(
        '\n'
      )
    )
    expect(doc.turns.length).toBe(2)
    expect(doc.turns[0].content).toBe('问题')
  })

  it('图片占位行进 attachments，正文不残留，大小解析为字节', () => {
    const doc = parseChatboxMd(
      [
        '**我**',
        '',
        '看这张图',
        '',
        '> 🖼 图片附件：photo.png（1.2 MB）',
        '',
        '---',
        '**AI**',
        '',
        '收到',
      ].join('\n')
    )
    expect(doc.turns[0].content).toBe('看这张图')
    expect(doc.turns[0].attachments).toEqual([
      { name: 'photo.png', sizeBytes: Math.round(1.2 * 1024 ** 2), available: false },
    ])
  })

  it('图片占位行大小无法解析时仍进 attachments（sizeBytes 0），正文不残留', () => {
    const doc = parseChatboxMd(
      [
        '**我**',
        '',
        '看这张图',
        '',
        '> 🖼 图片附件：Screenshot_20261213.jpg（960×1600，正文导出版不含图片数据）',
        '',
        '---',
        '**AI**',
        '',
        '收到',
      ].join('\n')
    )
    expect(doc.turns[0].content).toBe('看这张图')
    expect(doc.turns[0].attachments).toEqual([
      { name: 'Screenshot_20261213.jpg', sizeBytes: 0, available: false },
    ])
  })

  it('头部出现无法识别的行（非标题/元信息）时忽略且不报错', () => {
    const doc = parseChatboxMd(
      [
        '# 小D',
        '> 共 3 条 · 导出于 2026-12-13 10:20',
        '一段杂散文字',
        '---',
        '**我**',
        '',
        '你好',
        '',
        '---',
        '**AI**',
        '',
        '好',
      ].join('\n')
    )
    expect(doc.meta.title).toBe('小D')
    expect(doc.turns.length).toBe(2)
  })

  it('元信息只识别 共N条 / 导出于 / 含模型的段', () => {
    const doc = parseChatboxMd(
      [
        '# 小D',
        '> 未知模型 · 共 2044 条 · 导出于 2026-12-13 10:20',
        '> 仅含当前分支',
        '---',
        '**我**',
        '',
        'x',
        '',
        '---',
        '**AI**',
        '',
        'y',
      ].join('\n')
    )
    expect(doc.meta.model).toBe('未知模型')
    expect(doc.meta.total).toBe(2044)
    expect(doc.meta.exportedAt).toBe('2026-12-13 10:20')
  })

  it('说话人后没有任何内容时保留为空回复（真实导出存在，头部条数包含它）', () => {
    const doc = parseChatboxMd(['**我**', '', '---', '**AI**', '', '回答'].join('\n'))
    expect(doc.turns.length).toBe(2)
    expect(doc.turns[0]).toMatchObject({ role: 'user', content: '' })
    expect(doc.turns[1]).toMatchObject({ role: 'assistant', content: '回答' })
  })

  it('首行 # 交接包 识别为交接包文件', () => {
    const doc = parseChatboxMd(['# 交接包', '> 导出于 2026-12-13 10:20', '', '正文……'].join('\n'))
    expect(doc.meta.isHandoff).toBe(true)
    expect(doc.meta.title).toBe('交接包')
  })
})

describe('parseReadableSize', () => {
  it('解析常见单位', () => {
    expect(parseReadableSize('1.2 MB')).toBe(Math.round(1.2 * 1024 ** 2))
    expect(parseReadableSize('46 B')).toBe(46)
    expect(parseReadableSize('3 KB')).toBe(3 * 1024)
    expect(parseReadableSize('1 GB')).toBe(1024 ** 3)
    expect(parseReadableSize('12.5kb')).toBe(Math.round(12.5 * 1024))
  })

  it('无法解析返回 0', () => {
    expect(parseReadableSize('未知')).toBe(0)
    expect(parseReadableSize('')).toBe(0)
  })
})
