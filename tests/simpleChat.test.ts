import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  detectSimpleChatArchive,
  parseSimpleChatArchive,
} from '../src/services/chat/history/importSimpleChat.js'

const MANIFEST = JSON.stringify({
  format: 'simplechat-archive',
  version: 1,
  exportedAt: 1797141430167,
  conversations: 2,
  messages: 4,
  presets: 0,
  documents: 2,
  app: 'Orbit Chat',
})

/** markdown/*.md 与 Chatbox 导出格式完全相同。 */
const MD_ONE = [
  '# 你好',
  '> 未知模型 · 共 2 条 · 导出于 2026-12-13 13:57',
  '> 仅含当前分支、当前选中版本的正文，不含思考内容',
  '',
  '---',
  '',
  '**我**',
  '',
  '你好',
  '',
  '---',
  '',
  '**AI**',
  '',
  '你好！很高兴见到你。',
  '',
  '---',
].join('\n')

const MD_TWO = [
  '# 图片会话',
  '> 未知模型 · 共 2 条 · 导出于 2026-12-13 13:58',
  '',
  '---',
  '',
  '**我**',
  '',
  '',
  '',
  '> 🖼 图片附件：图片 2928×3904（2928×3904，正文导出版不含图片数据）',
  '',
  '---',
  '',
  '**AI**',
  '',
  '这是一个英语学习场景。',
  '',
  '---',
].join('\n')

const makeZip = (files: Record<string, string>) =>
  new File(
    [
      zipSync(
        Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)]))
      ),
    ],
    'simplechat-test.zip',
    { type: 'application/zip' }
  )

describe('SimpleChat / Orbit Chat 归档', () => {
  const archive = makeZip({
    'manifest.json': MANIFEST,
    // 真实备份里这是数百 MB 的大条目，导入时必须跳过（不解析）
    'backup.json': JSON.stringify({ format: 'simplechat-backup', version: 2, conversations: [] }),
    'markdown/0001-你好.md': MD_ONE,
    'markdown/0002-图片会话.md': MD_TWO,
  })

  it('识别 SimpleChat 归档', async () => {
    expect(await detectSimpleChatArchive(archive)).toBe(true)
  })

  it('Chatbox ZIP（manifest 为归档版本）不被误判', async () => {
    const chatboxZip = makeZip({
      'manifest.json': JSON.stringify({ export_format_version: 3 }),
      'chat_sessions/x.json': '{}',
    })
    expect(await detectSimpleChatArchive(chatboxZip)).toBe(false)
  })

  it('每个 markdown 文件转成一个会话，标题与消息正确', async () => {
    const parsed = await parseSimpleChatArchive(archive)
    expect(parsed.sessions.length).toBe(2)
    expect(parsed.documents).toBe(2)
    expect(parsed.skippedSessions).toBe(0)
    expect(parsed.sessions.map((session) => session.title)).toEqual(['你好', '图片会话'])
    expect(parsed.sessions[0].messages.length).toBe(2)
    expect(parsed.sessions[1].messages.length).toBe(2)
  })

  it('图片占位行进附件，正文不残留', async () => {
    const parsed = await parseSimpleChatArchive(archive)
    const user = parsed.sessions[1].messages[0]
    expect(user.role).toBe('user')
    if (user.role === 'user') {
      expect(user.content).toBe('')
      expect(user.files.length).toBe(1)
      expect(user.files[0].isImage).toBe(true)
    }
  })

  it('进度回调按文档数推进', async () => {
    const seen: number[] = []
    await parseSimpleChatArchive(archive, (processed) => seen.push(processed))
    expect(seen).toEqual([1, 2])
  })

  it('markdown 为空的会话计入 skippedSessions', async () => {
    const withEmpty = makeZip({
      'manifest.json': JSON.stringify({ format: 'simplechat-archive', version: 1, documents: 1 }),
      'markdown/0001-空.md': '# 空会话\n> 共 0 条\n',
    })
    const parsed = await parseSimpleChatArchive(withEmpty)
    expect(parsed.sessions.length).toBe(0)
    expect(parsed.skippedSessions).toBe(1)
  })

  it('manifest 缺失或格式不对时报错', async () => {
    const noManifest = makeZip({ 'markdown/0001-a.md': MD_ONE })
    await expect(parseSimpleChatArchive(noManifest)).rejects.toThrow()
    const wrongFormat = makeZip({
      'manifest.json': JSON.stringify({ format: 'other-app' }),
      'markdown/0001-a.md': MD_ONE,
    })
    await expect(parseSimpleChatArchive(wrongFormat)).rejects.toThrow()
  })
})
