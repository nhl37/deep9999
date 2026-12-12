/**
 * 聊天输入框的外部写入通道。
 *
 * 「让 AI 配置」这类按钮散在设置页、Git 状态条和技能面板里，层级上都拿不到
 * ChatPanel 的本地 state。这里用一个极小的注册表：ChatPanel 挂载时登记写入函数，
 * 其它面板调用 insertComposerText 把预置问题放进输入框，并复用输入框的聚焦逻辑。
 */
type ComposerInsert = (text: string) => void

let insertHandler: ComposerInsert | null = null

/** ChatPanel 挂载时登记；卸载时传 null 解除，避免写到已卸载的组件上。 */
export function setComposerInsert(handler: ComposerInsert | null): void {
  insertHandler = handler
}

/** 把文本写入聊天输入框并聚焦；没有挂载的输入框时返回 false。 */
export function insertComposerText(text: string): boolean {
  if (!insertHandler) {
    return false
  }
  insertHandler(text)
  return true
}
