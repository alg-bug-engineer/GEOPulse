// Shared by the worker, isolated content script and local reader. Only these
// two exact HTTPS origins and normal chat routes can take part in recording.
(() => {
  function site(id, name, origin, home, blank, route, permanent) {
    return Object.freeze({
      id,
      name,
      origin,
      home: origin + home,
      blank,
      route,
      permanent,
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
  );
  const deepseek = site(
    "deepseek",
    "DeepSeek",
    "https://chat.deepseek.com",
    "/",
    "/a/chat",
    /^(?:\/|\/a\/chat(?:\/s\/[a-z0-9-]{1,128})?\/?)$/i,
    /^\/a\/chat\/s\/[a-z0-9-]{1,128}$/i,
  );
  globalThis.organicSites = Object.freeze({
    doubao,
    deepseek,
    fromURL(url) {
      try {
        const { origin } = new URL(url);
        return origin === doubao.origin
          ? doubao
          : origin === deepseek.origin
            ? deepseek
            : null;
      } catch {
        return null;
      }
    },
  });
})();
