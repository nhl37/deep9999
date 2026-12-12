import type { AskUserPrompt, AskUserQuestion } from './types'

/** 末尾编号选项行：1. xxx / 2.xxx / 3、xxx / 4）xxx */
const OPTION_LINE = /^\s*(\d{1,2})\s*[.、)）]\s*(.+?)\s*$/

/** 问句行：整行以问号结尾。 */
const QUESTION_LINE = /[?？]\s*$/

/** 与 ask_user 工具同量级的上限，避免把长文档里的编号列表当成选项。 */
const MAX_QUESTIONS = 4
const MAX_OPTIONS = 8
/** 选项太长通常是正文步骤，不是可选答案。 */
const MAX_OPTION_CHARS = 80
const MAX_CONTENT_CHARS = 20000

/** 截止到 endExclusive 行，最后一个代码围栏是否还没闭合。 */
function insideCodeFence(lines: string[], endExclusive: number): boolean {
  let open = false
  for (let i = 0; i < endExclusive; i++) {
    if (/^\s*```/.test(lines[i])) {
      open = !open
    }
  }
  return open
}

/**
 * 从正文末尾往前找「问句 + 连续编号选项」。
 *
 * 模型偶尔把本该走 ask_user 的提问写成普通正文（`1. 确认修改 2. 先不修改 …`），
 * 界面就没有可点选的确认框。这里把这段正文还原成 AskUserPrompt，供宿主落盘复用。
 *
 * 只认正文末尾，且要求：\n<问句>[?？]\n1. xxx\n2. xxx 这种结构，
 * 问句独占一行并以问号结尾、选项紧挨下一行、编号从 1 连续、选项较短、不在代码块里。
 * 普通步骤列表、代码、表格都不会命中。
 */
export function extractAskFromText(content: string): AskUserPrompt | undefined {
  if (!content || content.length > MAX_CONTENT_CHARS) {
    return undefined
  }
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  let cursor = lines.length - 1
  while (cursor >= 0 && !lines[cursor].trim()) {
    cursor--
  }
  if (cursor < 0) {
    return undefined
  }

  const questions: AskUserQuestion[] = []
  while (questions.length < MAX_QUESTIONS) {
    // 1) 从尾部收集编号选项行：编号必须连续递减，收到 1 就停。
    //    不能像之前那样在 expected 归零后重新播种，否则问句行本身
    //    常带的「1.」编号会被当成选项吞掉，导致找不到问句。
    const options: string[] = []
    let expected = 0
    let started = false
    let firstOptionLine = -1
    for (let i = cursor; i >= 0; i--) {
      const match = lines[i].match(OPTION_LINE)
      if (!match) {
        break
      }
      const number = Number(match[1])
      const option = match[2].trim()
      if (!option || option.length > MAX_OPTION_CHARS) {
        break
      }
      if (!started) {
        expected = number
        started = true
      }
      if (number !== expected) {
        break
      }
      options.unshift(option)
      firstOptionLine = i
      expected--
      if (options.length > MAX_OPTIONS) {
        break
      }
      // 已经收到 1，编号序列完整；问句行即使也带「1.」也不能再吞。
      if (expected === 0) {
        break
      }
    }
    // 至少一个选项，且编号必须完整收到 1（expected 收回到 0）
    if (!options.length || options.length > MAX_OPTIONS || expected !== 0) {
      break
    }
    // 2) 选项上一行必须紧挨着问句：\n<问句>[?？]\n1. xxx
    const questionLine = firstOptionLine - 1
    if (questionLine < 0) {
      break
    }
    const question = lines[questionLine].trim()
    if (!QUESTION_LINE.test(question)) {
      break
    }
    // 3) 代码块里的编号不算
    if (insideCodeFence(lines, firstOptionLine)) {
      break
    }
    // 4) 第一个选项是「确认修改」时补上写授权标记：
    //    这条提问是从正文还原的，不带模型设置的 confirmWrite；补上后
    //    前端点选第一个选项即可授权写文件，不必再让模型用 ask_user 问第二次。
    const item: AskUserQuestion = { question, options }
    if (options[0].startsWith('确认修改')) {
      item.confirmWrite = true
    }
    questions.unshift(item)
    // 4) 继续往前找上一组问答（组与组之间允许空行）
    cursor = questionLine - 1
    while (cursor >= 0 && !lines[cursor].trim()) {
      cursor--
    }
    if (cursor < 0 || !OPTION_LINE.test(lines[cursor])) {
      break
    }
  }

  if (!questions.length) {
    return undefined
  }
  return { ...questions[0], questions }
}
