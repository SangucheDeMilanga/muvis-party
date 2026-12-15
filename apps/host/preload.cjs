const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("muvis", {
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  setFullscreen: (enabled) => ipcRenderer.invoke("set-fullscreen", enabled),
  isFullscreen: () => ipcRenderer.invoke("is-fullscreen"),
  mpv: {
    status: () => ipcRenderer.invoke("mpv-status"),
    open: (opts) => ipcRenderer.invoke("mpv-open", opts),
    setBounds: (bounds) => ipcRenderer.invoke("mpv-bounds", bounds),
    command: (cmd) => ipcRenderer.invoke("mpv-command", cmd),
    close: () => ipcRenderer.invoke("mpv-close"),
    onState: (cb) => {
      const listener = (_event, state) => cb(state);
      ipcRenderer.on("mpv-state", listener);
      return () => ipcRenderer.removeListener("mpv-state", listener);
    },
  },
});
