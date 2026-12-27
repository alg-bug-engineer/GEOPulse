// History pages render from JSON instead of a live event stream. Observe only
// the site's own current-chat load during an authorized, read-only job. No
// request body, request headers, raw response, or conversation text is stored.
(() => {
  const yb = location.hostname === "yuanbao.tencent.com";
  const ds = location.hostname === "chat.deepseek.com";
  const kimi = !ds && !yb;
  if (
    !yb &&
    !ds &&
    !["www.kimi.com", "kimi.moonshot.cn"].includes(location.hostname)
  )
    return;
  const path = location.pathname;
  const conversation = path.split("/").filter(Boolean).at(-1);
  if (
    !/^\/(?:a\/chat\/s|chat)\//.test(path) ||
    !/^[a-zA-Z0-9-]{8,64}$/.test(conversation)
  )
    return;
  const max = 4 * 1024 * 1024;
  const chatKeys = [
    "chat_session_id",
    "chat_id",
    "conversationId",
    "conversation_id",
    "chatId",
  ];
  const privateKey =
    /^(?:user|human|prompt|suggestion|question|answer|think|thought|thinking|reasoning|text|思考)(?:block|message|delta)?$/;
  const privateItem = (n) =>
    n?.user_type === 1 ||
    n?.user_type === "1" ||
    [
      n?.type,
      n?.event,
      n?.kind,
      n?.role,
      n?.speaker,
      n?.author?.role,
      n?.author,
    ].some((k) => typeof k === "string" && privateKey.test(key(k)));
  const key = (k) => String(k).toLowerCase().replace(/[_-]/g, "");
  const valid = (x) =>
    typeof x === "string" &&
    x.length <= 500 &&
    !/^\s*[\[{]|(?:bearer\s|(?:token|cookie|password|secret|session|api[-_]?key|authorization)\s*[:=])/i.test(
      x,
    );
  function eligible(raw) {
    try {
      const u = new URL(raw, location.href);
      if (u.origin !== location.origin || u.username || u.password) return;
      if (
        chatKeys.some((k) =>
          u.searchParams.getAll(k).some((id) => id !== conversation),
        )
      )
        return;
      const p = u.pathname;
      if (
        /auth|login|account|settings|telemetry|suggest|recommend|search|profile|upload|report|share|feedback|(?:conversation|chat)[_/-]?(?:list|recent)/i.test(
          p,
        )
      )
        return;
      if (!/(?:chat|conversation|message|history|getconv|listconv)/i.test(p))
        return;
      if (
        !/(?:history|detail|message|listconv|chat\/s\/|getconv|\/getchat|gethistory)/i.test(
          p,
        ) &&
        !p.split("/").includes(conversation)
      )
        return;
      return u;
    } catch {}
  }
  // An id-less Kimi message list can only be tied to this turn by its
  // complete set of result links. Keep candidate data in the page until
  // the verified, single-turn reader finishes expanding that exact list.
  function sourceAddress(raw) {
    try {
      if (typeof raw !== "string" || raw.length > 4096) return;
      const u = new URL(raw);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password) return;
      u.hash = "";
      return u.href;
    } catch {}
  }
  function resultAddresses(n, group, depth = 0) {
    if (
      !n ||
      typeof n !== "object" ||
      depth > 8 ||
      --group.left < 0 ||
      privateItem(n)
    )
      return;
    if (Array.isArray(n)) {
      for (const item of n) {
        resultAddresses(item, group, depth + 1);
        if (group.left < 0) break;
      }
      return;
    }
    const url = sourceAddress(n.url ?? n.link ?? n.href ?? n.sourceUrl);
    if (url) {
      group.urls.add(url);
      return;
    }
    for (const [k, v] of Object.entries(n)) {
      if (group.left < 0) break;
      if (!privateKey.test(key(k)) && !/image|avatar|icon|thumbnail/i.test(k))
        resultAddresses(v, group, depth + 1);
    }
  }
  function extract(json, url) {
    const queries = new Set(),
      summaries = new Set(),
      turns = new Map(),
      groups = [];
    const fromUrl =
      url.pathname.split("/").includes(conversation) ||
      chatKeys.some((k) => url.searchParams.get(k) === conversation);
    let matched = false;
    let left = 22000;
    function term(v, d = 0, found = queries) {
      if (--left < 0 || d > 4 || found.size >= 60) return;
      if (Array.isArray(v))
        for (const x of v.slice(0, 60)) term(x, d + 1, found);
      else if (v && typeof v === "object") {
        if (!privateItem(v))
          term(v.query ?? v.queryText ?? v.keyword ?? v.text, d + 1, found);
      } else if (valid(v) && v.trim()) found.add(v.trim());
    }
    function visit(
      n,
      depth = 0,
      search = false,
      owner = null,
      bound = fromUrl,
      field = "",
    ) {
      if (!n || typeof n !== "object" || depth > 16 || --left < 0) return;
      if (Array.isArray(n)) {
        for (const x of n) {
          visit(x, depth + 1, search, owner, bound, field);
          if (left < 0) break;
        }
        return;
      }
      const tag = key(n.type || n.kind || n.event || "");
      if (privateItem(n)) return;
      if (
        chatKeys.some((k) => typeof n[k] === "string" && n[k] !== conversation)
      )
        return;
      // Kimi can return {chat: {id}, messages: [...]}. The chat id can
      // bind that sibling message list, never unrelated envelope fields.
      const siblingID =
        n.chat?.id ??
        n.chat_session?.id ??
        n.chatSession?.id ??
        n.conversation?.id;
      const threadID =
        siblingID ?? (Array.isArray(n.messages) ? n.id : undefined);
      bound ||=
        chatKeys.some((k) => n[k] === conversation) ||
        (n.id === conversation &&
          /^(?:conversation|chat|chatsession|data|bizdata)$/.test(field));
      if (bound) matched = true;
      if (ds && tag === "toolsearch") {
        if (bound && Array.isArray(n.queries)) term(n.queries);
        return;
      }
      if (tag === "response") {
        if (ds && Array.isArray(n.fragments))
          visit(n.fragments, depth + 1, false, owner, bound, "fragments");
        return;
      }
      const mid =
        yb &&
        (n.convId ??
          n.conv_id ??
          n.messageId ??
          n.message_id ??
          (n.speaker === "ai" || field === "convs" ? n.id : null));
      if (
        typeof mid === "string" &&
        /^[\w-]{1,80}$/.test(mid) &&
        turns.size < 80
      ) {
        if (!turns.has(mid))
          turns.set(mid, { queries: new Set(), summaries: new Set() });
        owner = turns.get(mid);
      }
      if (
        ["search", "websearch", "searchplus"].includes(tag) ||
        /^(?:web_?search|search)$/i.test(
          n.toolName || n.tool_name || n.name || "",
        )
      )
        search = true;
      for (const [raw, v] of Object.entries(n)) {
        if (--left < 0) break;
        const k = key(raw);
        if (/^(messages|chatmessages)$/.test(k) && Array.isArray(v)) {
          if (typeof threadID === "string" && threadID !== conversation)
            continue;
          // A list may omit the thread id on its tool messages. Inherit
          // only from a single explicitly identified thread in the list.
          const threads = new Set(
            v
              .slice(0, 256)
              .flatMap((item) => chatKeys.map((name) => item?.[name]))
              .filter((x) => typeof x === "string" && x),
          );
          const current =
            v.length <= 256 && threads.size === 1 && threads.has(conversation);
          let scope = owner;
          if (
            kimi &&
            !bound &&
            !threadID &&
            !threads.size &&
            v.length <= 32 &&
            groups.length < 6
          ) {
            scope = { queries: new Set(), urls: new Set(), left: 6000 };
            groups.push(scope);
          }
          visit(
            v,
            depth + 1,
            false,
            scope,
            bound || threadID === conversation || current,
            k,
          );
          continue;
        }
        if (privateKey.test(k)) continue;
        if (
          /^(?:user|human|prompt|question|answer|reasoning|thinking|thought|think|suggestions?|request|credentials?|profile|config|setting|token|cookie|auth)$/.test(
            k,
          )
        )
          continue;
        if (
          /^(?:web)?search(?:quer(?:y|ies|ylist)|keywords?|words?|terms?)$/.test(
            k,
          ) ||
          (search && /^(?:queries|keywords|querylist|searchwords)$/.test(k)) ||
          (search &&
            /^(?:arguments|input|args|params)$/.test(field) &&
            k === "query")
        ) {
          if (owner || bound) term(v, 0, owner?.queries);
          continue;
        }
        if (
          yb &&
          owner &&
          /^(?:title|label|summary|searchsummary|actiontitle|steptitle|displaytitle|name)$/.test(
            k,
          ) &&
          valid(v) &&
          /^已搜索\s*\S/.test(v.trim()) &&
          owner.summaries.size < 30
        )
          owner.summaries.add(v.trim());
        if (
          kimi &&
          owner?.urls &&
          /^(?:searchresult|references|searchresults|webresults|results)$/.test(
            k,
          )
        )
          resultAddresses(v, owner);
        const inside =
          /^(?:search|websearch|searchinfo|searchdata|searchblock)$/.test(k) ||
          (search && /^(?:args|arguments|input|params|data|metadata)$/.test(k));
        if (
          typeof v === "object" &&
          /^(?:docs|references|results|reflist|referencelist|searchresults|webresults)$/.test(
            k,
          )
        ) {
          // A result may carry an explicit search_query. Never use a
          // result's own bare "query", title or snippet as a term.
          if (Array.isArray(v) && (bound || owner))
            for (const r of v.slice(0, 512)) {
              if (!r || typeof r !== "object" || privateItem(r)) continue;
              for (const name of [
                "search_query",
                "searchQuery",
                "search_queries",
                "searchQueries",
              ])
                if (r[name] != null) term(r[name], 0, owner?.queries);
            }
          continue;
        }
        if (typeof v === "object") visit(v, depth + 1, inside, owner, bound, k);
        else if (
          typeof v === "string" &&
          v.length < max &&
          /^\s*[{[]/.test(v) &&
          (/^(?:payload|data|metadata|ext|extra|extension|chatmessages|messages)$/.test(
            k,
          ) ||
            (yb && k === "content" && !tag) ||
            inside)
        ) {
          try {
            visit(JSON.parse(v), depth + 1, inside, owner, bound, k);
          } catch {}
        }
      }
    }
    visit(json);
    return { queries, summaries, matched, turns, groups };
  }
  window.addEventListener(
    "bcl-history-begin",
    () => {
      if (location.pathname !== path) return;
      let on = true,
        count = 0;
      const active = () => on && location.pathname === path;
      const collected = [],
        readers = new Set();
      const xhr = XMLHttpRequest.prototype;
      const oldOpen = xhr.open,
        oldFetch = window.fetch;
      function record(body, url) {
        if (!active() || collected.length >= 12) return;
        try {
          if (typeof body === "string" && body.length > max) return;
          const data = typeof body === "string" ? JSON.parse(body) : body;
          if (data && typeof data === "object")
            collected.push(extract(data, url));
        } catch {}
      }
      function open(method, raw, ...rest) {
        const ret = oldOpen.call(this, method, raw, ...rest);
        if (active() && eligible(raw) && count++ < 12)
          this.addEventListener(
            "load",
            () => {
              if (!active() || this.status !== 200) return;
              const u = eligible(this.responseURL);
              if (
                !u ||
                !/^(?:application\/json|text\/json)\b/i.test(
                  this.getResponseHeader("content-type") || "",
                )
              )
                return;
              if (["", "text", "json"].includes(this.responseType))
                record(this.response, u);
            },
            { once: true },
          );
        return ret;
      }
      async function read(res, url) {
        let size = 0,
          s = "";
        const reader = res.body.getReader(),
          decoder = new TextDecoder();
        readers.add(reader);
        try {
          while (active()) {
            const { done, value } = await reader.read();
            if (done) {
              record(s + decoder.decode(), url);
              break;
            }
            if ((size += value.length) > max) {
              reader.cancel().catch(() => {});
              break;
            }
            s += decoder.decode(value, { stream: true });
          }
        } finally {
          readers.delete(reader);
          if (on && requested && readers.size === 0) publish();
        }
      }
      async function fetch(...args) {
        const res = await oldFetch.apply(this, args);
        try {
          if (!active() || !eligible(args[0]?.url || args[0])) return res;
          const u = eligible(res.url);
          if (
            u &&
            res.ok &&
            res.body &&
            count++ < 12 &&
            /^application\/json\b/i.test(
              res.headers.get("content-type") || "",
            ) &&
            Number(res.headers.get("content-length")) <= max
          )
            read(res.clone(), u).catch(() => {});
        } catch {}
        return res;
      }
      window.fetch = fetch;
      xhr.open = open;
      let requested = false,
        drain;
      const timeout = setTimeout(stop, 120000);
      function stop() {
        on = false;
        clearTimeout(timeout);
        if (drain) clearTimeout(drain);
        if (xhr.open === open) xhr.open = oldOpen;
        if (window.fetch === fetch) window.fetch = oldFetch;
        for (const reader of readers) reader.cancel().catch(() => {});
        collected.length = 0;
        window.removeEventListener("bcl-history-read", report);
        window.removeEventListener("bcl-patrol-stream-end", stop);
        window.removeEventListener("pagehide", stop);
      }
      function report() {
        if (requested) return;
        requested = true;
        if (readers.size) drain = setTimeout(publish, 1200);
        else publish();
      }
      function publish() {
        if (!active()) return stop();
        const ai = yb
          ? document.querySelectorAll("[data-conv-speaker=ai][data-conv-id]")
          : [];
        const turn =
          ai.length === 1 ? ai[0].getAttribute("data-conv-id") : null;
        const usable = collected.filter((c) =>
          yb ? turn && c.turns.has(turn) : c.matched,
        );
        let listMatched = false;
        if (kimi) {
          const candidates = collected
            .flatMap((c) => c.groups)
            .filter((x) => x.queries.size);
          if (candidates.length) {
            const links = [
              ...document.querySelectorAll(
                ".segment-assistant .toolcall-container.toolcall-web_search a.search-tool-detail-item[href]",
              ),
            ];
            const page = new Set(links.map((a) => sourceAddress(a.href)));
            const matches = candidates.filter(
              (x) =>
                x.left > 0 &&
                page.size >= 3 &&
                page.size === x.urls.size &&
                [...page].every((u) => x.urls.has(u)),
            );
            if (matches.length === 1) {
              const exact = matches[0];
              listMatched = true;
              usable.push({
                turns: new Map(),
                queries: exact.queries,
                summaries: [],
              });
            }
          }
        }
        const list = (k) =>
          [
            ...new Set(
              usable.flatMap((c) => [
                ...(yb ? [] : c[k]),
                ...(c.turns.get(turn)?.[k] || []),
              ]),
            ),
          ].slice(0, 60);
        window.postMessage(
          {
            source: "GEO_PULSE_SSE",
            type: "HISTORY",
            streamId: "history",
            queries: list("queries"),
            summaries: list("summaries"),
            matched: usable.length > 0,
            listMatched,
          },
          location.origin,
        );
        stop();
      }
      window.addEventListener("bcl-history-read", report);
      window.addEventListener("bcl-patrol-stream-end", stop);
      window.addEventListener("pagehide", stop);
    },
    { once: true },
  );
})();
