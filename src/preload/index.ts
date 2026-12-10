import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ShortcutResult, ShortcutState, SlateApi, WindowState } from '@shared/api'

function on(channel: string, handler: () => void): () => void {
  const listener = (): void => handler()
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.off(channel, listener)
  }
}

function onEvent<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => handler(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.off(channel, listener)
  }
}

const api: SlateApi = {
  note: {
    load: (): Promise<string> => ipcRenderer.invoke('note:load'),
    save: (content: string): void => {
      ipcRenderer.send('note:save', content)
    }
  },
  settings: {
    get: (): Promise<ShortcutState> => ipcRenderer.invoke('settings:get'),
    setShortcut: (accelerator: string): Promise<ShortcutResult> =>
      ipcRenderer.invoke('settings:set-shortcut', accelerator),
    onOpen: (handler) => on('settings:open', handler)
  },
  window: {
    hide: (): void => {
      ipcRenderer.send('window:hide')
    },
    startDrag: (): void => {
      ipcRenderer.send('frame:drag-start')
    },
    startResize: (edge): void => {
      ipcRenderer.send('frame:resize-start', edge)
    },
    endGesture: (): void => {
      ipcRenderer.send('frame:gesture-end')
    },
    toggleMaximize: (): void => {
      ipcRenderer.send('frame:toggle-maximize')
    },
    getState: (): Promise<WindowState> => ipcRenderer.invoke('window:get-state'),
    onMaximized: (handler) => onEvent<boolean>('window:maximized', handler),
    onShown: (handler) => on('window:shown', handler),
    onFlush: (handler) => on('note:flush', handler)
  }
}

contextBridge.exposeInMainWorld('slate', api)
