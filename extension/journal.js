// Durable queue and verified conversation paths, separate from exported captures.
const journalDB = new Promise((resolve, reject) => {
  const request = indexedDB.open("collector-queue", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("entries");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function journal(key, value) {
  const db = await journalDB;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      "entries",
      value === undefined ? "readonly" : "readwrite",
    );
    const store = tx.objectStore("entries");
    const request =
      value === undefined
        ? store.get(key)
        : value === null
          ? store.delete(key)
          : store.put(value, key);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}
async function restoreQueue() {
  const { queue } = await chrome.storage.session.get("queue");
  if (queue) return;
  const saved = await journal("queue");
  if (!saved?.items.length) return;
  saved.running = false;
  saved.error = "已恢复上次批次，请核对后继续。已提交的问题只尝试读取原对话。";
  for (const task of saved.items) {
    delete task.tab;
    delete task.documentId;
    // After a browser restart, the new tab must re-validate the original
    // conversation before it may receive a fresh, read-only check window.
    if (task.phase) task.restored = true;
  }
  await chrome.storage.session.set({ queue: saved });
}
async function removeCheckpoints(ids) {
  if (!ids.length) return;
  const db = await journalDB;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("entries", "readwrite");
    for (const id of ids) tx.objectStore("entries").delete(id);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
