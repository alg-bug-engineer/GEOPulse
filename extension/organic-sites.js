// Only normal web chats on these exact origins participate. The two
// DOM-only sites never receive batch or response-stream scripts.
(() => {
  function site(
    id,
    name,
    origin,
    home,
    blank,
    route,
    permanent,
    stream = false,
  ) {
    return Object.freeze({
      id,
      name,
      origin,
      home: origin + home,
      blank,
      route,
      permanent,
      stream,
      path(pathname) {
        if (typeof pathname !== "string" || !route.test(pathname)) return "";
        return pathname === "/" ? blank : pathname.replace(/\/$/, "");
      },
    });
  }
  const doubao = site(
    "doubao",
    "豆包",
    "https://www.doubao.com",
    "/chat/",
    "/chat",
    /^(?:\/|\/chat(?:\/(?:local_[\w-]{1,160}|\d{1,100}))?\/?)$/,
    /^\/chat\/\d+$/,
    true,
  );
  const deepseek = site(
    "deepseek",
    "DeepSeek",
    "https://chat.deepseek.com",
    "/",
    "/a/chat",
    /^(?:\/|\/a\/chat(?:\/s\/[a-z0-9-]{1,128})?\/?)$/i,
    /^\/a\/chat\/s\/[a-z0-9-]{1,128}$/i,
    true,
  );
  const chatgpt = site(
    "chatgpt",
    "ChatGPT",
    "https://chatgpt.com",
    "/",
    "/",
    /^\/(?:c\/[\w-]{1,128}\/?)?$/,
    /^\/c\/[\w-]{1,128}$/,
  );
  const gemini = site(
    "gemini",
    "Gemini",
    "https://gemini.google.com",
    "/app",
    "/app",
    /^(?:\/|\/(?:u\/\d{1,3}\/)?app(?:\/[\w-]{1,128})?\/?)$/,
    /^\/(?:u\/\d{1,3}\/)?app\/[\w-]{1,128}$/,
  );
  const all = Object.freeze([doubao, deepseek, chatgpt, gemini]);
  globalThis.organicSites = Object.freeze({
    doubao,
    deepseek,
    chatgpt,
    gemini,
    all,
    // Search cards mounted solely inside a thought follow its privacy setting
    // through storage, deletion, and every export format.
    thoughtOnly(step) {
      return (
        step.kind === "thought" ||
        (step.kind === "search" &&
          typeof step.id === "string" &&
          step.id.startsWith("search-thought-"))
      );
    },
    fromURL(url) {
      try {
        const { origin } = new URL(url);
        return all.find((s) => s.origin === origin) || null;
      } catch {
        return null;
      }
    },
  });
})();
