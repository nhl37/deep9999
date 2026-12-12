import { dialog, type BrowserWindow } from 'electron'
import type { ProjectInfo } from '@shared/types'
import { projectService } from '@core/project'

/**
 * 目录选择属于宿主能力（需要 Electron 对话框），因此留在客户端；
 * core 只负责「给定路径 -> 打开项目」。
 */
export async function openProjectDialog(
  owner: BrowserWindow | null
): Promise<ProjectInfo | null> {
  const options: Electron.OpenDialogOptions = {
    title: '打开项目文件夹',
    properties: ['openDirectory', 'createDirectory']
  }
  const result = owner
    ? await dialog.showOpenDialog(owner, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) {
    return null
  }
  return projectService.open(result.filePaths[0])
}
