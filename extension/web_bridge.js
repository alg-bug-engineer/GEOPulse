(function () {
  "use strict";

  const ALLOWED_ORIGINS = new Set([
    "https://brandcitelab.com",
    "https://www.brandcitelab.com",
    "http://127.0.0.1:8000",
    "http://localhost:8000"
  ]);

  if (!ALLOWED_ORIGINS.has(window.location.origin)) return;

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || data.type !== "BCL_EXT_AUTH_TOKEN") return;
    const token = typeof data.token === "string" ? data.token.trim() : "";
    if (!token.startsWith("bcl_")) return;

    chrome.runtime.sendMessage({ type: "BCL_SAVE_CLOUD_TOKEN", token }, (res) => {
      const ok = Boolean(!chrome.runtime.lastError && res && res.ok);
      window.postMessage(
        { type: "BCL_EXT_AUTH_ACK", ok },
        window.location.origin
      );
    });
  });
})();
