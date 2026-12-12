/**
 * 「用户主动展开/收起」时的滚动保护钩子。
 *
 * 思考过程这些块散在 DefaultMessageView 等子组件里，
 * 拿不到聊天区的滚动容器；它们一展开高度就变，聊天区的 ResizeObserver 会当成
 * 「有新内容进来」直接贴到底部，用户点开的那张卡被顶出视口。
 * 所以由 ChatPanel 注册一份实现，这些块展开前喊一声 holdChatScroll() 即可。
 */
type ScrollHoldHandler = () => void

let handler: ScrollHoldHandler | null = null

/** ChatPanel 挂载时注册自己的「记住滚动位置」实现，卸载时传 null 注销。 */
export function setScrollHoldHandler(next: ScrollHoldHandler | null): void {
  handler = next
}

/** 展开/收起前调用：让聊天区留住当前滚动位置，别把视口甩到底部。 */
export function holdChatScroll(): void {
  handler?.()
}
