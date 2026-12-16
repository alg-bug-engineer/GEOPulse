const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const { join } = require("node:path");
const { readFileSync, writeFileSync } = require("node:fs");
const { fork } = require("node:child_process");

app.setPath("userData", join(app.getPath("appData"), "Risk Lab Collector"));

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 660,
    title: "BrandCiteLab Collector Studio · AI 多平台采集终端",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const worker = fork(join(__dirname, "service.mjs"), [], {
    execPath: process.env.RISK_NODE,
    env: process.env,
  });

  async function saveExportJson(jsonText, defaultName = "capture_results.json") {
    if (!jsonText || win.isDestroyed()) return;
    const { filePath } = await dialog.showSaveDialog(win, {
      title: "导出标准采集结果包 (capture_results.json)",
      defaultPath: defaultName,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!filePath) return;
    writeFileSync(filePath, jsonText, "utf8");
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());

  worker.on("message", (data) => {
    if (data && typeof data === "object" && "__exportJson" in data) {
      void saveExportJson(data.__exportJson, data.defaultName);
      return;
    }
    if (!win.isDestroyed()) win.webContents.send("state", data);
  });
  worker.on("exit", () => app.quit());
  win.on("closed", () => worker.disconnect());

  ipcMain.on("command", async (e, msg) => {
    if (e.sender !== win.webContents || !msg || typeof msg !== "object") return;
    if (msg.op === "open_external") {
      if (typeof msg.url === "string" && /^https?:\/\//i.test(msg.url)) {
        shell.openExternal(msg.url).catch(() => {});
      }
      return;
    }
    if (msg.op === "import_dialog") {
      const { filePaths } = await dialog.showOpenDialog(win, {
        title: "导入标准任务包 (task_batch.json)",
        properties: ["openFile"],
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!filePaths.length) return;
      worker.send({ op: "import_file", content: readFileSync(filePaths[0], "utf8") });
      return;
    }
    if (msg.op === "export_dialog") {
      if (msg.json) {
        await saveExportJson(msg.json, msg.defaultName || "capture_results.json");
      } else {
        worker.send({
          op: "request_export",
          ids: Array.isArray(msg.ids) ? msg.ids : null,
          defaultName: msg.defaultName || "capture_results.json",
        });
      }
      return;
    }
    worker.send(msg);
  });

  win.loadFile(join(__dirname, "dist/index.html")).then(() => {
    worker.send({ op: "init" });
  });
});
