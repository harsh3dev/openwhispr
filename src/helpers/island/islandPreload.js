const { contextBridge, ipcRenderer } = require("electron");

// Minimal, read-only bridge: the island only listens.
contextBridge.exposeInMainWorld("island", {
  onState: (cb) => ipcRenderer.on("island-state", (_e, state) => cb(state)),
  onLayout: (cb) => ipcRenderer.on("island-layout", (_e, layout) => cb(layout)),
  onLevel: (cb) => ipcRenderer.on("island-level", (_e, level) => cb(level)),
});
