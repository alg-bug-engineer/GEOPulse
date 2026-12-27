// The host page receives no queue information or permission to send.
(() => {
  const page = location.href;
  chrome.runtime
    .sendMessage({ type: "historyReader" })
    .then((allowed) => {
      if (allowed !== true || location.href !== page) return;
      // Only the isolated world can set this grant. A page message cannot
      // authorize history capture, start a queue or submit a question.
      globalThis.bclHistoryPage = page;
      const events = ["pointerdown", "keydown", "beforeinput"];
      function interrupt(e) {
        if (e?.type && !e.isTrusted) return;
        globalThis.bclHistoryPage = null;
        window.dispatchEvent(new Event("bcl-patrol-stream-end"));
        for (const name of events)
          window.removeEventListener(name, interrupt, true);
        chrome.runtime.onMessage?.removeListener(cancel);
      }
      function cancel(m) {
        if (m?.op === "stopHistory") interrupt();
      }
      chrome.runtime.onMessage?.addListener(cancel);
      for (const name of events) window.addEventListener(name, interrupt, true);
      window.dispatchEvent(new Event("bcl-history-begin"));
    })
    .catch(() => {});
})();
