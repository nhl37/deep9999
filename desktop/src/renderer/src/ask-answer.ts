import type { AskUserPrompt, AskUserQuestion } from '@shared/types'

/** ask_user 的完整问题列表；旧会话只存了第一个问题，这里补成数组。 */
export function askQuestionsOf(askUser?: AskUserPrompt): AskUserQuestion[] {
  if (!askUser) {
    return []
  }
  return askUser.questions?.length
    ? askUser.questions.map((item) => ({
        question: item.question ?? '',
        options: item.options ?? [],
        writeTarget: item.writeTarget,
        confirmWrite: item.confirmWrite
      }))
    : [
        {
          question: askUser.question ?? '',
          options: askUser.options ?? [],
          writeTarget: askUser.writeTarget,
          confirmWrite: askUser.confirmWrite
        }
      ]
}

/**
 * 模型偶尔会把 ask_user 的问题和选项又写进正文，提问卡片会再渲染一遍。
 * 只删正文末尾「同一问题 + 后面只剩这些选项」的尾块；有方案、分析等正文时不动，避免误伤。
 */
export function stripRepeatedAsk(content: string, questions: AskUserQuestion[]): string {
  let text = content
  for (const question of questions) {
    const title = question.question.trim()
    if (!title) {
      continue
    }
    const at = text.lastIndexOf(title)
    if (at < 0) {
      continue
    }
    const tail = text.slice(at + title.length).trim()
    if (!tail) {
      text = text.slice(0, at).trimEnd()
      continue
    }
    const options = new Set(question.options.map((option) => option.trim()).filter(Boolean))
    const lines = tail
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    const onlyOptions =
      lines.length > 0 &&
      lines.every((line) => options.has(line.replace(/^(?:\d+[.、)]|[-*•])\s*/, '').trim()))
    if (onlyOptions) {
      text = text.slice(0, at).trimEnd()
    }
  }
  return text
}

/**
 * 这个选项是否算「写文件确认动作」：
 * confirmWrite=true 只认第一个选项；数组则认列出的序号（1-based）。
 */
export function isConfirmOption(question: AskUserQuestion, optionIndex: number): boolean {
  const confirmWrite = question.confirmWrite
  if (confirmWrite === true) {
    return optionIndex === 0
  }
  if (Array.isArray(confirmWrite)) {
    return confirmWrite.includes(optionIndex + 1)
  }
  return false
}

/**
 * 用户点中的选项是否算写文件授权。
 * 没有 confirmWrite 标记的老卡片保留兼容：以「确认修改」开头的选项视为确认。
 */
export function isConfirmPick(question: AskUserQuestion, picked: string | undefined): boolean {
  if (!picked) {
    return false
  }
  const optionIndex = question.options.indexOf(picked)
  if (optionIndex >= 0 && isConfirmOption(question, optionIndex)) {
    return true
  }
  return question.confirmWrite === undefined && picked.trim().startsWith('确认修改')
}

/**
 * 把用户在提问卡片里点选的选项拼成一句回答。
 * 多问题时带上「问题N：」，模型才能把选项对回自己的问题；没选的题跳过，
 * 由调用方把输入框里手打的内容另起一行补上。
 */
export function buildAskAnswer(
  questions: AskUserQuestion[],
  picks: Record<number, string>
): string {
  return questions
    .map((_, index) => {
      const pick = picks[index]
      if (!pick) {
        return ''
      }
      return questions.length > 1 ? `问题${index + 1}：${pick}` : pick
    })
    .filter(Boolean)
    .join('；')
}
