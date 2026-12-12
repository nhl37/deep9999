// 自动生成，勿手改；运行 `npm run core:stub` 重建。
const missing = (name: string): never => {
  throw new Error(`[Deep9999] 核心未加载：${name}。设置 DEEP9999_CORE 指向核心仓，或使用官方发行版。`)
}

export const projectService: { contentHash(path: string, root?: string): string; getAssociationMap(): Record<string, any[]>; [key: string]: any } = ((...args: any[]) => missing('project.projectService')) as any
export type projectService = any
