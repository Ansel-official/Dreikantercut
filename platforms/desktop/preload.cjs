/**
 * 预加载脚本：只暴露极小面（保存文件 / 系统信息），保持 contextIsolation。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dkc', {
  isElectron: true,
  platform: process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux',
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  /**
   * 弹出原生保存对话框并写入文件
   * @param {ArrayBuffer|Uint8Array} data
   * @param {string} filename
   */
  saveFile: (data, filename) => ipcRenderer.invoke('dkc:save-file', { data, filename }),
  reveal: (p) => ipcRenderer.invoke('dkc:reveal', p),
  info: () => ipcRenderer.invoke('dkc:info'),
});
