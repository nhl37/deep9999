import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

// 核心源码在私有仓；编译混淆后作为公开 npm 包 @deep9999/core 发布，用户 npm install 自动获得。
// 解析顺序：DEEP9999_CORE -> 平级源码仓 -> 混淆包 -> 内置桩。桩只保证可编译，AI 功能不可用。
const envCore = process.env.DEEP9999_CORE ? resolve(process.env.DEEP9999_CORE) : ''
const localCore = resolve(__dirname, '../../deep9999-core/src')
const pkgCore = resolve(__dirname, 'node_modules/@deep9999/core/dist')
const stubCore = resolve(__dirname, 'src/core-stub')
const coreRoot = process.env.DEEP9999_FORCE_STUB === '1'
  ? stubCore
  : process.env.DEEP9999_FORCE_PKG === '1' ? pkgCore
  : envCore && existsSync(envCore) ? envCore
  : existsSync(localCore) ? localCore
  : existsSync(pkgCore) ? pkgCore
  : stubCore
if (coreRoot === stubCore && !process.env.DEEP9999_QUIET_STUB) {
  console.warn('[Deep9999] 未检出核心源码/包，使用内置桩构建（可编译/审计，AI 功能不可用）。设置 DEEP9999_CORE 可启用完整功能。')
}

const sharedAlias = {
  '@shared': resolve(__dirname, '../packages/shared'),
  '@core': coreRoot
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@modelcontextprotocol/sdk', '@deep9999/core'] })],
    resolve: { alias: sharedAlias }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: sharedAlias }
  },
  renderer: {
    resolve: {
      alias: {
        ...sharedAlias,
        '@renderer': resolve(__dirname, 'src/renderer/src')
      }
    },
    plugins: [react()]
  }
})
