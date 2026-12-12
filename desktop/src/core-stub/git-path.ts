// 自动生成，勿手改；运行 `npm run core:stub` 重建。
const missing = (name: string): never => {
  throw new Error(`[Deep9999] 核心未加载：${name}。设置 DEEP9999_CORE 指向核心仓，或使用官方发行版。`)
}

export const gitEnv: { <T = any>(...args: any[]): any; new (...args: any[]): any; [key: string]: any } = ((...args: any[]) => missing('git-path.gitEnv')) as any
export type gitEnv = any
export const resolveGit: { <T = any>(...args: any[]): any; new (...args: any[]): any; [key: string]: any } = ((...args: any[]) => missing('git-path.resolveGit')) as any
export type resolveGit = any
export const setGitOverride: { <T = any>(...args: any[]): any; new (...args: any[]): any; [key: string]: any } = ((...args: any[]) => missing('git-path.setGitOverride')) as any
export type setGitOverride = any
