const { contextBridge, ipcRenderer } = require('electron')

const call = (name) => async (arg) => {
  const answer = await ipcRenderer.invoke('bg', name, arg)
  if (answer.error !== undefined) throw new Error(answer.error)
  return answer.value
}
const names = ['state', 'connect', 'cancelConnect', 'disconnect', 'choose', 'installLocal', 'cancelInstall', 'removeLocal',
  'generate', 'edit', 'cancel', 'setWallpaper', 'saveAs', 'reveal', 'remove', 'openKeyPage',
  'downloadUpdate', 'installUpdate', 'openRelease']

contextBridge.exposeInMainWorld('bg', {
  ...Object.fromEntries(names.map((n) => [n, call(n)])),
  on(event, fn) {
    if (!['progress', 'install', 'update'].includes(event)) throw new Error('Unknown event')
    const listener = (_e, data) => fn(data)
    ipcRenderer.on(event, listener)
    return () => ipcRenderer.removeListener(event, listener)
  },
})
