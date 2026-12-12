import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import type { UiPluginInfo } from '@shared/types'
import { UI_PLUGIN_GUIDE } from '@shared/ui-plugin-api'
import type { CustomToolExec } from '@core/engine'
import { installUiPluginFromPath } from './ui-plugins'

function assertInsideProject(projectRoot: string, input: string): string {
  const root = realpathSync(projectRoot)
  const candidate = isAbsolute(input) ? input : resolve(root, input)
  if (!existsSync(candidate) || !statSync(candidate).isDirectory()) {
    throw new Error('插件目录不存在')
  }
  const real = realpathSync(candidate)
  const rel = relative(root, real)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('只能安装当前项目内的插件目录')
  }
  return real
}

/**
 * 主 AI 的插件宿主工具：先读手册，再安装。
 * 安装工具只在打开了项目时提供，且源目录必须位于项目内。
 */
export function pluginHostTools(options: {
  projectRoot: string | null
  onInstalled: (plugins: UiPluginInfo[]) => void
}): CustomToolExec[] {
  const tools: CustomToolExec[] = [
    {
      name: 'ui_plugin_guide',
      spec: {
        name: 'ui_plugin_guide',
        description:
          '界面插件开发手册：生成或修改 deep9999 界面插件前先调用，返回 plugin.json 字段、权限、桥接 API、示例路径和安装流程。',
        parameters: { type: 'object', properties: {} }
      },
      execute: async () => ({ success: true, result: UI_PLUGIN_GUIDE })
    }
  ]
  if (!options.projectRoot) {
    return tools
  }
  const projectRoot = options.projectRoot
  tools.push({
    name: 'ui_plugin_install',
    spec: {
      name: 'ui_plugin_install',
      description:
        '把当前项目内的界面插件目录安装到应用并启用（默认覆盖同 id 旧版本）。生成或修改插件文件后调用；源目录必须包含 plugin.json。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '插件目录相对当前项目根的路径；插件在项目根时填 "."'
          },
          overwrite: {
            type: 'boolean',
            description: '同 id 已安装时是否覆盖，默认 true'
          }
        },
        required: ['path']
      }
    },
    execute: async (args) => {
      const input = typeof args['path'] === 'string' ? args['path'].trim() : ''
      if (!input) {
        return { success: false, result: 'path 不能为空' }
      }
      try {
        const source = assertInsideProject(projectRoot, input)
        let installedId = ''
        try {
          const manifest: unknown = JSON.parse(readFileSync(join(source, 'plugin.json'), 'utf8'))
          if (manifest && typeof manifest === 'object' && !Array.isArray(manifest)) {
            const id = (manifest as Record<string, unknown>)['id']
            installedId = typeof id === 'string' ? id : ''
          }
        } catch {
          installedId = ''
        }
        const plugins = installUiPluginFromPath(source, args['overwrite'] !== false)
        options.onInstalled(plugins)
        const installed = plugins.find((plugin) => plugin.id === installedId)
        return {
          success: true,
          result: installed
            ? `已安装并启用插件「${installed.name}」（id: ${installed.id}，版本 ${installed.version}）。${
                installed.slots.includes('chat.main')
                  ? '到「设置 → 界面插件」可把它设为主聊天界面。'
                  : '右侧面板会显示这个插件。'
              }`
            : '插件已安装并启用。'
        }
      } catch (error) {
        return {
          success: false,
          result: `安装失败：${error instanceof Error ? error.message : String(error)}`
        }
      }
    }
  })
  return tools
}
