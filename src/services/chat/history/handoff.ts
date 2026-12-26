/** 交接包里的一轮原文。 */
export type HandoffRound = { role: 'user' | 'assistant'; content: string }

const formatExportTime = (date: Date): string => {
  const pad = (value: number, length = 2) => String(value).padStart(length, '0')
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  ].join(' ')
}

/**
 * 生成交接包 Markdown：
 * - 主体 = 当前对话的**全部**原文（Chatbox 导出同款格式，可直接再次导入恢复完整会话）；
 * - 附加「人物提示词 / 人设」（可选）：作为第一条 `**我**` 消息写入，恢复后随上下文继承；
 * - 文件首行固定为 `# 交接包`，导入端据此识别。
 */
export const buildHandoffDoc = (persona: string, rounds: HandoffRound[], now: Date): string => {
  const sections = [`# 交接包`, `> 导出于 ${formatExportTime(now)}`, `> 共 ${rounds.length} 轮原文`]
  const personaText = persona.trim()
  if (personaText) {
    sections.push(``, `---`, ``, `**我**`, ``, `【人物提示词人设】`, personaText)
  }
  for (const round of rounds) {
    sections.push(
      ``,
      `---`,
      ``,
      `**${round.role === 'user' ? '我' : 'AI'}**`,
      ``,
      round.content.trim()
    )
  }
  return `${sections.join('\n').trim()}\n`
}

/** 对话轮次（user + assistant 交替，保留未完成的最后一问）。 */
export const collectRounds = (
  turns: { role: 'user' | 'assistant'; content: string }[]
): HandoffRound[] => turns.filter((turn) => turn.content.trim() !== '')

/**
 * 取最近 N 轮（整对，user 开头）。交接包发送受模型上下文限制，
 * 超长对话默认只导最近若干轮，避免请求被服务端拒绝或页面卡死。
 */
export const takeLastRounds = (rounds: HandoffRound[], limit: number): HandoffRound[] => {
  const pairs: HandoffRound[][] = []
  let current: HandoffRound[] = []
  for (const round of rounds) {
    if (round.role === 'user' && current.length > 0) {
      pairs.push(current)
      current = []
    }
    current.push(round)
  }
  if (current.length > 0) {
    pairs.push(current)
  }
  return pairs.slice(-limit).flat()
}
