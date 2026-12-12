// 自动生成，勿手改；运行 `npm run core:stub` 重建。
const missing = (name: string): never => {
  throw new Error(`[Deep9999] 核心未加载：${name}。设置 DEEP9999_CORE 指向核心仓，或使用官方发行版。`)
}

export const needsRuntimeFacts: { <T = any>(...args: any[]): any; new (...args: any[]): any; [key: string]: any } = ((...args: any[]) => missing('failure-preflight.needsRuntimeFacts')) as any
export type needsRuntimeFacts = any
export const needsWritePermission: { <T = any>(...args: any[]): any; new (...args: any[]): any; [key: string]: any } = ((...args: any[]) => missing('failure-preflight.needsWritePermission')) as any
export type needsWritePermission = any
export const PreflightQuestion: { <T = any>(...args: any[]): any; new (...args: any[]): any; [key: string]: any } = ((...args: any[]) => missing('failure-preflight.PreflightQuestion')) as any
export type PreflightQuestion = any
