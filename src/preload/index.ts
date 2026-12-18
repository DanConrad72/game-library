import { contextBridge, ipcRenderer } from 'electron'
import type { Api, LaunchStatus, PhonePadsView, RunningGame } from '../shared/types'

const api: Api = {
  getLibrary: () => ipcRenderer.invoke('library:get'),
  refreshLibrary: () => ipcRenderer.invoke('library:refresh'),
  launch: (id) => ipcRenderer.invoke('game:launch', id),
  install: (id) => ipcRenderer.invoke('game:install', id),
  openFolder: (id) => ipcRenderer.invoke('game:openFolder', id),
  toggleFavorite: (id) => ipcRenderer.invoke('game:toggleFavorite', id),
  addCustomGame: () => ipcRenderer.invoke('game:addCustom'),
  removeCustomGame: (id) => ipcRenderer.invoke('game:removeCustom', id),
  setControllerFix: (id, enabled, restartSteam) => ipcRenderer.invoke('game:setControllerFix', id, enabled, restartSteam),
  setGameDs4: (id, enabled) => ipcRenderer.invoke('game:setDs4', id, enabled),
  setDs4ForEpic: (enabled) => ipcRenderer.invoke('ds4:setForEpic', enabled),
  browseDs4Path: () => ipcRenderer.invoke('ds4:browse'),
  isDs4Running: () => ipcRenderer.invoke('ds4:isRunning'),
  closeDs4: () => ipcRenderer.invoke('ds4:close'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  getSteamAccounts: () => ipcRenderer.invoke('steam:accounts'),
  setSteamAccount: (id) => ipcRenderer.invoke('steam:setAccount', id),
  setSteamApiKey: (key) => ipcRenderer.invoke('steam:setApiKey', key),
  epicSignIn: () => ipcRenderer.invoke('epic:signIn'),
  epicSignOut: () => ipcRenderer.invoke('epic:signOut'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  getRunning: () => ipcRenderer.invoke('games:running'),
  onRunningChanged: (cb) => {
    const fn = (_e: unknown, running: RunningGame[]): void => cb(running)
    ipcRenderer.on('games:running', fn)
    return () => ipcRenderer.removeListener('games:running', fn)
  },
  onLibraryChanged: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('library:changed', fn)
    return () => ipcRenderer.removeListener('library:changed', fn)
  },
  focusGame: (id) => ipcRenderer.invoke('game:focus', id),
  closeGame: (id, force) => ipcRenderer.invoke('game:close', id, force),
  getFreeGames: () => ipcRenderer.invoke('epic:freeGames'),
  getPhonePads: () => ipcRenderer.invoke('phone:get'),
  setPhonePadsEnabled: (on) => ipcRenderer.invoke('phone:setEnabled', on),
  resetPhoneLink: (slot) => ipcRenderer.invoke('phone:resetLink', slot),
  disconnectPhone: (slot) => ipcRenderer.invoke('phone:disconnect', slot),
  allowPhoneFirewall: () => ipcRenderer.invoke('phone:allowFirewall'),
  setPhonePadType: (type) => ipcRenderer.invoke('phone:setType', type),
  setToggleSetting: (key, on) => ipcRenderer.invoke('settings:setToggle', key, on),
  setControllerEngine: (engine) => ipcRenderer.invoke('controller:setEngine', engine),
  controllerTest: (on) => ipcRenderer.invoke('controller:test', on),
  setLights: (change) => ipcRenderer.invoke('controller:setLights', change),
  controllerSlots: () => ipcRenderer.invoke('controller:slots'),
  listControllers: () => ipcRenderer.invoke('controller:list'),
  onReturnHome: (cb) => {
    const fn = (): void => cb()
    ipcRenderer.on('app:returnHome', fn)
    return () => ipcRenderer.removeListener('app:returnHome', fn)
  },
  onNotice: (cb) => {
    const fn = (_e: Electron.IpcRendererEvent, text: string, kind: 'ok' | 'error'): void => cb(text, kind)
    ipcRenderer.on('app:notice', fn)
    return () => ipcRenderer.removeListener('app:notice', fn)
  },
  onLaunchStatus: (cb) => {
    const fn = (_e: unknown, status: LaunchStatus): void => cb(status)
    ipcRenderer.on('game:launchStatus', fn)
    return () => ipcRenderer.removeListener('game:launchStatus', fn)
  },
  onPhonePadsChanged: (cb) => {
    const fn = (_e: unknown, view: PhonePadsView): void => cb(view)
    ipcRenderer.on('phone:changed', fn)
    return () => ipcRenderer.removeListener('phone:changed', fn)
  }
}

contextBridge.exposeInMainWorld('api', api)
