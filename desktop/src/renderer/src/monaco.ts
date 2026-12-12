import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

interface WorkerEnvironment {
  getWorker(moduleId: string, label: string): Worker
}

const environment: WorkerEnvironment = {
  getWorker(_moduleId: string, label: string): Worker {
    switch (label) {
      case 'json':
        return new jsonWorker()
      case 'css':
      case 'scss':
      case 'less':
        return new cssWorker()
      case 'html':
      case 'handlebars':
      case 'razor':
        return new htmlWorker()
      case 'typescript':
      case 'javascript':
        return new tsWorker()
      default:
        return new editorWorker()
    }
  }
}

;(self as unknown as { MonacoEnvironment: WorkerEnvironment }).MonacoEnvironment = environment
loader.config({ monaco })

monaco.editor.defineTheme('deep9999-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '6A7078', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'E6E8EC' },
    { token: 'string', foreground: 'B9BDC4' },
    { token: 'number', foreground: 'D6D9DE' },
    { token: 'type', foreground: 'C8CCD2' },
    { token: 'function', foreground: '9AA0A8' }
  ],
  colors: {
    'editor.background': '#16171a',
    'editor.foreground': '#d2d4d8',
    'editorLineNumber.foreground': '#4c4e54',
    'editorLineNumber.activeForeground': '#a0a3a9',
    'editor.lineHighlightBackground': '#1e2023',
    'editor.selectionBackground': '#3a3d43',
    'editorCursor.foreground': '#e6e8ec',
    'editorIndentGuide.background1': '#26282c',
    'editorWidget.background': '#1f2124',
    'editorSuggestWidget.background': '#1f2124',
    'minimap.background': '#16171a',
    'scrollbarSlider.background': '#3a3d4366',
    'scrollbarSlider.hoverBackground': '#4c4f5580'
  }
})

monaco.editor.defineTheme('deep9999-light', {
  base: 'vs',
  inherit: true,
  rules: [
    { token: 'comment', foreground: '8B8E95', fontStyle: 'italic' },
    { token: 'keyword', foreground: '26282D' },
    { token: 'string', foreground: '4A4C52' },
    { token: 'number', foreground: '3F4147' },
    { token: 'type', foreground: '55585F' },
    { token: 'function', foreground: '6B6D75' }
  ],
  colors: {
    'editor.background': '#ffffff',
    'editor.foreground': '#24252a',
    'editorLineNumber.foreground': '#a0a3a9',
    'editorLineNumber.activeForeground': '#4a4c52',
    'editor.lineHighlightBackground': '#f0f0f2',
    'editor.selectionBackground': '#dcdcdf',
    'editorCursor.foreground': '#26282d',
    'editorIndentGuide.background1': '#dcdcdf',
    'editorWidget.background': '#ffffff',
    'editorSuggestWidget.background': '#ffffff',
    'minimap.background': '#ffffff',
    'scrollbarSlider.background': '#cbd0d666',
    'scrollbarSlider.hoverBackground': '#9aa0a880'
  }
})

export { monaco }
