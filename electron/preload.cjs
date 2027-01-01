const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (cb) => {
  const fn = (_e, ...args) => cb(...args);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('api', {
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (patch) => ipcRenderer.send('state:save', patch),

  pathForFile: (file) => webUtils.getPathForFile(file),
  classify: (paths) => ipcRenderer.invoke('files:classify', paths),
  describe: (paths) => ipcRenderer.invoke('files:describe', paths),
  scanFolder: (folder) => ipcRenderer.invoke('files:scan', folder),
  scanTextures: (model) => ipcRenderer.invoke('files:textures', model),
  siblings: (model) => ipcRenderer.invoke('files:siblings', model),
  exists: (p) => ipcRenderer.invoke('files:exists', p),
  reveal: (p) => ipcRenderer.send('files:reveal', p),

  pickModels: () => ipcRenderer.invoke('dialog:models'),
  pickFolders: () => ipcRenderer.invoke('dialog:folder'),
  pickImage: (near) => ipcRenderer.invoke('dialog:image', near),

  saveImage: (bytes, name) => ipcRenderer.invoke('image:save', bytes, name),
  saveModel: (bytes, near, name) => ipcRenderer.invoke('model:save', bytes, near, name),
  copyImage: (bytes) => ipcRenderer.send('image:copy', bytes),
  copyText: (text) => ipcRenderer.send('text:copy', text),

  requestThumb: (file) => ipcRenderer.invoke('thumb:request', file),
  cancelThumb: (p) => ipcRenderer.send('thumb:cancel', p),
  holdThumbs: (on) => ipcRenderer.send('thumb:hold', on),
  onThumb: on('thumb:done'),

  language: ipcRenderer.sendSync('language:get'),
  setLanguage: (lang) => ipcRenderer.send('language:set', lang),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  openUpdate: () => ipcRenderer.send('update:open'),

  setTheme: (dark) => ipcRenderer.send('window:theme', dark),
  onOpenFiles: on('open-files'),
  ready: () => ipcRenderer.send('renderer:ready'),

  // Yalnızca gizli küçük resim penceresi kullanır.
  onThumbJob: on('thumb:job'),
  thumbReady: () => ipcRenderer.send('thumb:worker-ready'),
  thumbDone: (id, result) => ipcRenderer.send('thumb:worker-done', id, result),
});
