const { contextBridge, ipcRenderer } = require("electron");

const listen = (channel, cb) => {
  const handler = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("api", {
  getState: () => ipcRenderer.invoke("state:get"),
  chooseFolder: () => ipcRenderer.invoke("folder:choose"),
  openFolder: () => ipcRenderer.invoke("folder:open"),
  setAi: (value) => ipcRenderer.invoke("ai:set", value),
  saveKey: (key) => ipcRenderer.invoke("key:save", key),
  clearKey: () => ipcRenderer.invoke("key:clear"),
  run: (mode, dry) => ipcRenderer.invoke("run", mode, dry), // once | reorganize | undo
  setBackground: (opts) => ipcRenderer.invoke("bg:set", opts),
  getRules: () => ipcRenderer.invoke("rules:get"),
  setRules: (rules) => ipcRenderer.invoke("rules:set", rules),
  resetRules: () => ipcRenderer.invoke("rules:reset"),
  testRule: (name) => ipcRenderer.invoke("rules:test", name),
  startWatch: () => ipcRenderer.invoke("watch:start"),
  stopWatch: () => ipcRenderer.invoke("watch:stop"),
  onLog: (cb) => listen("log", cb),
  onState: (cb) => listen("state", cb),
});
