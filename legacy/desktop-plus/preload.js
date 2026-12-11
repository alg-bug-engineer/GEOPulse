const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("geoAPI", {
  getInitData: () => ipcRenderer.invoke("get-init-data"),
  getLoginStatus: () => ipcRenderer.invoke("get-login-status"),
  openLoginWindow: (platformKey) => ipcRenderer.invoke("open-login-window", platformKey),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  saveDB: (db) => ipcRenderer.invoke("save-db", db),
  createProject: (name) => ipcRenderer.invoke("create-project", name),
  deleteProject: (projectId) => ipcRenderer.invoke("delete-project", projectId),
  startPatrol: (payload) => ipcRenderer.invoke("start-patrol", payload),
  stopPatrol: () => ipcRenderer.invoke("stop-patrol"),
  expandPrompts: (payload) => ipcRenderer.invoke("expand-prompts", payload),
  generateFeedingDraft: (payload) => ipcRenderer.invoke("generate-feeding-draft", payload),
  exportReport: (payload) => ipcRenderer.invoke("export-report", payload),

  // v3.0 新增核心 Agent 接口
  aiOnboardParse: (payload) => ipcRenderer.invoke("ai-onboard-parse", payload),
  fetchAndDeconstructArticle: (payload) => ipcRenderer.invoke("fetch-and-deconstruct-article", payload),
  auditDraftGeo: (payload) => ipcRenderer.invoke("audit-draft-geo", payload),
  loadSandboxData: () => ipcRenderer.invoke("load-sandbox-data"),

  onLog: (cb) => ipcRenderer.on("patrol-log", (_e, data) => cb(data)),
  onWorkerStatus: (cb) => ipcRenderer.on("worker-status", (_e, data) => cb(data)),
  onRecord: (cb) => ipcRenderer.on("patrol-record", (_e, data) => cb(data)),
  onStarted: (cb) => ipcRenderer.on("patrol-started", (_e, data) => cb(data)),
  onFinished: (cb) => ipcRenderer.on("patrol-finished", (_e, data) => cb(data)),
  onLoginStatus: (cb) => ipcRenderer.on("login-status-updated", (_e, data) => cb(data))
});