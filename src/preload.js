const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desk', {
  getState: () => ipcRenderer.invoke('state:get'),
  addAccount: name => ipcRenderer.invoke('account:add', name),
  renameAccount: (id, name) => ipcRenderer.invoke('account:rename', id, name),
  deleteAccount: id => ipcRenderer.invoke('account:delete', id),
  selectTab: id => ipcRenderer.invoke('tab:select', id),
  closeTab: id => ipcRenderer.invoke('tab:close', id),
  browserAction: (action, url) => ipcRenderer.invoke('browser:action', action, url),
  onState: callback => ipcRenderer.on('state:update', (_event, state) => callback(state))
});
