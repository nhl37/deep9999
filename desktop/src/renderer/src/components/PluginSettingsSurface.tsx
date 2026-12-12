import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import type {
  AppLanguage,
  AppSettings,
  AppTheme,
  UiPluginInfo,
  UiPluginSettingPage
} from '@shared/types'
import { tr } from '@shared/i18n'

interface PluginRequest {
  source: 'deep9999-plugin'
  apiVersion: 1
  instanceId: string
  type: 'ready' | 'request'
  requestId?: string
  method?: string
  params?: Record<string, unknown>
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+': /, '')
    .replace(/^(?:[A-Za-z]*Error: )/, '')
}

/**
 * 插件自带的设置页：只做沙箱承载与最小 API 桥接，
 * 页面本身由插件用 HTML / React / Vue 编写，宿主不内置任何表单。
 */
export default function PluginSettingsSurface({
  plugin,
  page,
  theme,
  language,
  onSettingsChange
}: {
  plugin: UiPluginInfo
  page: UiPluginSettingPage
  theme: AppTheme
  language: AppLanguage
  /** 插件在设置页保存设置后，宿主同步草稿，避免本次会话内读到旧值。 */
  onSettingsChange?: (settings: AppSettings) => void
}): React.JSX.Element {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [reloadToken, setReloadToken] = useState(0)
  const instanceId = useMemo(
    () => `${plugin.id}-settings-${page.id}-${Math.random().toString(36).slice(2, 10)}`,
    [page.id, plugin.id]
  )
  const permissions = useMemo(() => new Set<string>(plugin.permissions), [plugin.permissions])

  const post = useCallback((message: Record<string, unknown>): void => {
    iframeRef.current?.contentWindow?.postMessage(message, '*')
  }, [])

  const sendInit = useCallback((): void => {
    post({
      source: 'deep9999-host',
      apiVersion: 1,
      type: 'init',
      instanceId,
      payload: {
        pluginId: plugin.id,
        pageId: page.id,
        title: page.title,
        theme,
        language,
        permissions: [...permissions]
      }
    })
  }, [instanceId, language, page.id, page.title, permissions, plugin.id, post, theme])

  const handleRequest = useCallback(
    async (request: PluginRequest): Promise<void> => {
      if (request.type === 'ready') {
        sendInit()
        return
      }
      const requestId = request.requestId
      if (typeof requestId !== 'string' || !requestId) {
        return
      }
      const requirePermission = (permission: string): void => {
        if (!permissions.has(permission)) {
          throw new Error(`插件没有声明 ${permission} 权限`)
        }
      }
      try {
        const result = await (async (): Promise<unknown> => {
          switch (request.method) {
            case 'context.get':
              return {
                pluginId: plugin.id,
                pageId: page.id,
                title: page.title,
                theme,
                language
              }
            case 'prompts.list': {
              requirePermission('prompts.read')
              return window.api.prompts.list()
            }
            case 'tools.list': {
              requirePermission('settings.write')
              return window.api.skills.tools()
            }
            case 'settings.get': {
              requirePermission('settings.write')
              // 设置页是可信管理入口，返回真实 settings（含 customTools），不走聊天 context 的脱敏。
              return window.api.settings.get()
            }
            case 'settings.save': {
              requirePermission('settings.write')
              const patch = request.params?.['patch']
              if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
                throw new Error('settings.save 需要 patch 对象')
              }
              const current = await window.api.settings.get()
              const saved = await window.api.settings.save({
                ...current,
                ...(patch as Partial<AppSettings>)
              })
              onSettingsChange?.(saved)
              return saved
            }
            case 'storage.get': {
              const key = request.params?.['key']
              if (typeof key !== 'string' || !key) {
                throw new Error('storage.get 需要 key')
              }
              return window.api.uiPlugins.dataGet(plugin.id, key)
            }
            case 'storage.set': {
              const key = request.params?.['key']
              if (typeof key !== 'string' || !key) {
                throw new Error('storage.set 需要 key')
              }
              await window.api.uiPlugins.dataSet(
                plugin.id,
                key,
                request.params?.['value'] ?? null
              )
              return true
            }
            case 'roles.list':
              return window.api.uiPlugins.rolesList(plugin.id)
            case 'roles.add': {
              const role = request.params?.['role']
              if (!role || typeof role !== 'object' || Array.isArray(role)) {
                throw new Error('roles.add 需要 role 对象')
              }
              return window.api.uiPlugins.roleAdd(
                plugin.id,
                role as {
                  name: string
                  description?: string
                  prompt: string
                  promptEn?: string
                  tools?: string[]
                }
              )
            }
            case 'roles.remove': {
              const roleId = request.params?.['id']
              if (typeof roleId !== 'string' || !roleId) {
                throw new Error('roles.remove 需要 id')
              }
              await window.api.uiPlugins.roleRemove(plugin.id, roleId)
              return true
            }
            default:
              throw new Error(`设置页不支持的插件 API：${String(request.method)}`)
          }
        })()
        post({
          source: 'deep9999-host',
          apiVersion: 1,
          type: 'response',
          instanceId,
          requestId,
          result
        })
      } catch (error) {
        post({
          source: 'deep9999-host',
          apiVersion: 1,
          type: 'response',
          instanceId,
          requestId,
          error: errorText(error)
        })
      }
    },
    [instanceId, language, onSettingsChange, page.id, page.title, permissions, plugin.id, post, sendInit, theme]
  )
  const requestHandlerRef = useRef(handleRequest)
  requestHandlerRef.current = handleRequest

  useEffect(() => {
    const listener = (event: MessageEvent): void => {
      if (event.source !== iframeRef.current?.contentWindow) {
        return
      }
      const message = event.data as PluginRequest | null
      if (
        !message ||
        message.source !== 'deep9999-plugin' ||
        message.apiVersion !== 1 ||
        message.instanceId !== instanceId
      ) {
        return
      }
      void requestHandlerRef.current(message)
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [instanceId])

  const src = useMemo(() => {
    const entry = page.entry.split('/').map(encodeURIComponent).join('/')
    return `d9-plugin://${plugin.id}/${entry}?instanceId=${encodeURIComponent(instanceId)}`
  }, [instanceId, page.entry, plugin.id])

  return (
    <div className="plugin-settings-surface">
      <iframe
        key={reloadToken}
        ref={iframeRef}
        className="plugin-frame"
        src={src}
        title={`${plugin.name} · ${page.title}`}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        onLoad={() => {
          setStatus('ready')
          sendInit()
        }}
        onError={() => setStatus('error')}
      />
      {status === 'loading' ? (
        <div className="plugin-status">
          <Loader2 size={16} className="spinning" />
          <span>{tr('正在加载插件设置…')}</span>
        </div>
      ) : null}
      {status === 'error' ? (
        <div className="plugin-status plugin-status-error">
          <span>{tr('插件设置页加载失败。请检查 settings 入口文件与静态资源路径。')}</span>
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              setStatus('loading')
              setReloadToken((value) => value + 1)
            }}
          >
            <RefreshCw size={13} />
            {tr('重新加载')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
