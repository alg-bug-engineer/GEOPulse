const { ipcRenderer, contextBridge } = require("electron");

contextBridge.exposeInMainWorld("lab", {
  send: (msg) => ipcRenderer.send("command", msg),
  listen: (fn) => {
    const handler = (_, data) => fn(data);
    ipcRenderer.on("state", handler);
    return () => ipcRenderer.removeListener("state", handler);
  },
});
