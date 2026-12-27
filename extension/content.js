(() => {
  // Unsupported documents must not register any patrol or editor handlers.
  if (typeof adapter === "undefined" || !adapter) return;
  const { platform, user, assistant } = adapter;
  const searchLabel = (s) =>
    /^已搜索\s*\S/.test(s) &&
    !/^已搜索\s*\d+\s*(?:次资料|个网页|个页面)$/.test(s.trim());
  const outsideTranscript = [
    "nav,aside,dialog,[role=dialog],[role=navigation],[role=menu],form,[contenteditable=true],#flow_chat_sidebar",
    "[hidden],[inert],[aria-hidden=true],details:not([open])",
    "[data-testid*=think i],[data-testid*=reason i],[data-testid*=suggest i],[class*=thinking i],[class*=think- i],[class*=reasoning i],[class*=suggest i]",
  ].join(",");
  const ignored = [
    outsideTranscript,
    adapter.auxiliary,
    adapter.excludedBody,
    "button:not([data-copy-href]):not([data-url]),[role=toolbar],script,style,svg,textarea,input,iframe",
  ]
    .filter(Boolean)
    .join(",");
  function rendered(el) {
    if (visible(el)) return true;
    if (getComputedStyle(el).display !== "contents") return false;
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getClientRects().length > 0;
  }
  const tags = new Set(
    "p br hr h1 h2 h3 h4 h5 h6 strong b em i s del ul ol li pre code blockquote table thead tbody tr th td sup sub mark div span".split(
      " ",
    ),
  );
  function structure(node, refs, depth = 0) {
    if (node.nodeType === 3) return node.data;
    if (node.nodeType !== 1 || node.matches(ignored) || !rendered(node))
      return null;
    if (depth > 60) return bodyText(node);
    const children = [...node.childNodes]
      .map((c) => structure(c, refs, depth + 1))
      .filter(Boolean);
    // A single Yuanbao badge can refer to several drawer entries.
    if (Array.isArray(refs.get(node)))
      return {
        tag: "span",
        children: refs
          .get(node)
          .map((ref) => ({ tag: "span", ref, children: [] })),
      };
    if (!children.length && !refs.has(node) && !node.matches("br,hr"))
      return null;
    return {
      tag: tags.has(node.localName) ? node.localName : "span",
      ref: refs.get(node),
      children,
    };
  }
  function clean(raw) {
    try {
      const u = new URL(raw, location.href);
      if (!/^https?:$/.test(u.protocol)) return;
      u.username = u.password = "";
      u.hash =
        typeof collectorSafeHash === "function"
          ? collectorSafeHash(u.hash)
          : "";
      for (const k of [...u.searchParams.keys()])
        if (
          /key|token|auth|session|sign|cookie|password|secret|^(code|did|iid|u_code|flow_extra|device_id|share_app_id)$/i.test(
            k,
          )
        )
          u.searchParams.delete(k);
      return u.href;
    } catch {}
  }
  function bodyText(node) {
    // innerText preserves rendered tables/paragraphs. If auxiliary cards are
    // nested in a body, walk only its rendered children rather than hiding UI.
    if (!node.querySelector(ignored)) return node.innerText;
    return [...node.childNodes]
      .map((child) => {
        if (child.nodeType === 3) return child.data;
        if (child.nodeType !== 1 || child.matches(ignored) || !rendered(child))
          return "";
        return bodyText(child) + (child.matches("p,div,br,li") ? "\n" : "");
      })
      .join("");
  }
  function blocksFor(turn, role) {
    const choices =
      role === "user"
        ? [adapter.userBody]
        : [adapter.answerBody, adapter.alternateBody];
    for (const selector of choices.filter(Boolean)) {
      if (turn.matches(selector)) return [turn];
      const found = [...turn.querySelectorAll(selector)].filter(
        (el) => !el.closest(ignored) && rendered(el),
      );
      if (found.length)
        return found.filter(
          (el) => !found.some((parent) => parent !== el && parent.contains(el)),
        );
    }
    return [turn];
  }
  function readBody(blocks, refs) {
    if (blocks.length === 1)
      return {
        text: bodyText(blocks[0]).trim(),
        tree: structure(blocks[0], refs),
      };
    return {
      text: blocks
        .map(bodyText)
        .filter((text) => text.trim())
        .join("\n")
        .trim(),
      tree: {
        tag: "div",
        children: blocks.map((el) => structure(el, refs)).filter(Boolean),
      },
    };
  }
  function confirmedDoubaoAnswer() {
    if (!adapter.complete) return true;
    const row = messageRows()?.at(-1);
    if (row?.role !== "assistant") return false;
    const reply = row.el;
    if (
      !reply.querySelector(
        [adapter.answerBody, adapter.alternateBody].filter(Boolean).join(","),
      )
    )
      return true;
    // Ignore e.g. code-copy and thought-copy controls when deciding whether
    // the final message has arrived. The site can render answers in stages.
    return (
      !!job.streamAnswer ||
      [...reply.querySelectorAll(adapter.complete)].some(
        (el) =>
          !el.closest(
            "pre,code," + outsideTranscript + "," + adapter.excludedBody,
          ) && el.checkVisibility({ visibilityProperty: true }),
      )
    );
  }
  function yuanbaoCards(turn) {
    const id = turn.getAttribute("data-conv-id");
    if (!id) return [];
    const row = ".agent-dialogue-references__item[dt-cid]";
    return [
      ...document.querySelectorAll(
        row + " .hyc-common-markdown__ref_card[data-url]",
      ),
    ].filter(
      (card) =>
        card.closest(row)?.getAttribute("dt-cid") === id &&
        /^https?:\/\//i.test(card.dataset.url) &&
        clean(card.dataset.url),
    );
  }
  function yuanbaoCount(turn) {
    const counts = new Set();
    for (const control of turn.querySelectorAll(
      '[data-toolbar-type="citation"]',
    )) {
      if (
        !visible(control) ||
        control.closest(
          outsideTranscript + ",pre,code,.agent-dialogue-references__item",
        )
      )
        continue;
      for (const text of [
        control.getAttribute("aria-label"),
        control.title,
        control.innerText,
      ]) {
        const match = text
          ?.trim()
          .match(
            /^(?:共|已)?(?:引用|参考)(?:了|来源|资料|文献)?\s*[（(：:]?\s*([1-9]\d{0,3})\s*(?:篇|条|个|份)?(?:来源|资料|文献|网页)?[）)]?(?:作为参考)?$/,
          );
        if (match) counts.add(Number(match[1]));
      }
    }
    // Do not infer a count from superscripts or numbers in the answer.
    return counts.size === 1 ? [...counts][0] : 0;
  }
  function doubaoCards(turn, links) {
    for (const card of turn.querySelectorAll(adapter.excludedBody)) {
      if (
        !rendered(card) ||
        card.closest(
          outsideTranscript +
            ",pre,code,[role=toolbar],[data-testid*=message_action]",
        ) ||
        card.querySelector(adapter.excludedBody)
      )
        continue;
      // A card may have its own URL and unrelated actions. Only consider
      // a descendant when the card has no URL and exactly one actual link.
      const candidates = card.matches("a[href],[data-url],[data-copy-href]")
        ? [card]
        : [
            ...card.querySelectorAll("a[href],[data-url],[data-copy-href]"),
          ].filter(
            (el) =>
              rendered(el) &&
              !el.closest(outsideTranscript + ",button,[role=toolbar]"),
          );
      if (candidates.length !== 1) continue;
      const el = candidates[0];
      const raw = el.dataset.copyHref || el.dataset.url || el.href;
      if (!/^https?:\/\//i.test(raw)) continue;
      const url = clean(raw);
      if (!url || links.some((l) => l.url === url)) continue;
      const citation =
        card.matches('[data-testid*="reference_card"],[data-citation]') ||
        el.matches("[data-copy-href],[data-citation]");
      links.push({
        url,
        citation,
        kind: citation ? "citation" : "result",
        title:
          el.dataset.copyLabel ||
          card.querySelector("h3,h4")?.innerText?.trim() ||
          el.title ||
          el.getAttribute("aria-label") ||
          el.innerText?.trim() ||
          "",
      });
    }
  }
  const roleKeys = [
    "data-message-author-role",
    "data-turn",
    "data-role",
    "data-author",
  ];
  const roleSelector = roleKeys
    .flatMap((key) => ["[" + key + "=user]", "[" + key + "=assistant]"])
    .join(",");
  function rowNodes(selector) {
    return [...document.querySelectorAll(selector)].filter(
      (el) =>
        !el.closest(ignored + ",pre,code") &&
        rendered(el) &&
        !el.parentElement.closest(selector),
    );
  }
  function sameTranscript(a, b) {
    if (a.parentElement === b.parentElement) return true;
    const log = a.closest("[role=log],[data-testid=conversation]");
    return log && log === b.closest("[role=log],[data-testid=conversation]");
  }
  // Native wrappers own their nested markup. A fallback must describe an
  // ordered pair, not two unrelated text blocks found anywhere on the page.
  // null denotes conflicting evidence: never treat that as a blank new chat.
  function messageRows() {
    const containers = rowNodes(user + "," + assistant);
    const roles = rowNodes(roleSelector);
    const rows = [];
    for (const el of containers) {
      const main = el.matches(assistant);
      let role = main ? "assistant" : "user";
      if (platform === "DeepSeek" && !main) {
        // Both speakers share .ds-message. Some versions expose only a
        // rendered .ds-markdown rather than the dedicated answer wrapper.
        const markdown = [...el.querySelectorAll(adapter.compactReply)].some(
          (node) => !node.closest(ignored) && rendered(node),
        );
        if (
          markdown ||
          roleKeys.some((k) => el.getAttribute(k) === "assistant")
        )
          role = "assistant";
      }
      if (
        roleKeys.some(
          (k) =>
            el.getAttribute(k) === (role === "user" ? "assistant" : "user"),
        )
      )
        return null;
      rows.push({ el, role });
    }
    const detached = roles.filter(
      (el) =>
        !containers.some((node) => node.contains(el) || el.contains(node)),
    );
    if (adapter.compactUser && (rows.length || detached.length)) {
      const unrelated = rowNodes(adapter.compactUser).some(
        (el) =>
          ![...containers, ...detached].some(
            (owner) => owner.contains(el) || el.contains(owner),
          ),
      );
      if (unrelated) return null;
    }
    if (detached.length) {
      if (rows.length) return null;
      for (const el of detached) {
        const values = new Set(
          roleKeys
            .map((key) => el.getAttribute(key))
            .filter((value) => value === "assistant" || value === "user"),
        );
        if (values.size !== 1) return null;
        rows.push({ el, role: [...values][0] });
      }
      if (
        !roleKeys.some((key) =>
          rows.every(({ el, role }) => el.getAttribute(key) === role),
        )
      )
        return null;
    } else if (
      adapter.compactReply &&
      (!rows.length || (rows.length === 1 && rows[0].role === "user"))
    ) {
      const question =
        rows[0]?.el ||
        (adapter.compactUser && rowNodes(adapter.compactUser)[0]);
      if (!question) return rows;
      if (!rows.length) {
        if (rowNodes(adapter.compactUser).length !== 1) return null;
        rows.push({ el: question, role: "user" });
      }
      const replies = rowNodes(adapter.compactReply).filter(
        (el) => !question.contains(el) && sameTranscript(question, el),
      );
      if (replies.length > 1) return null;
      if (replies.length) {
        if (
          !(
            question.compareDocumentPosition(replies[0]) &
            Node.DOCUMENT_POSITION_FOLLOWING
          )
        )
          return null;
        rows.push({ el: replies[0], role: "assistant" });
      }
    }
    if (
      detached.length &&
      rows.length > 1 &&
      !sameTranscript(rows[0].el, rows[1].el)
    )
      return null;
    if (
      rows.some(
        ({ role }, index) => role !== (index % 2 ? "assistant" : "user"),
      )
    )
      return null;
    return rows;
  }
  function hasTranscript() {
    return messageRows()?.length !== 0;
  }
  function turns() {
    const rows = messageRows();
    if (!rows || (taskId && rows.length > 2)) return [];
    return rows
      .map(({ el: n, role }) => {
        const blocks = blocksFor(n, role);
        const links = [],
          refs = new Map();
        let missingSources = 0;
        for (const a of n.querySelectorAll(
          "a[href],[data-url],[data-copy-href]",
        )) {
          if (
            !rendered(a) ||
            a.closest(outsideTranscript) ||
            (adapter.excludedBody && a.closest(adapter.excludedBody)) ||
            (adapter.auxiliary && a.closest(adapter.auxiliary))
          )
            continue;
          if (
            !blocks.some((block) => block.contains(a)) &&
            !a.closest(
              adapter.source + "," + adapter.search + ",[data-citation]",
            )
          )
            continue;
          const url = clean(a.dataset.copyHref || a.dataset.url || a.href);
          if (!url) continue;
          const citation = !!a.closest(
            adapter.source +
              ',sup,[data-citation],[data-copy-href],[class*="citation"],[class*="ref_card"],[data-testid*="citation"]',
          );
          const wrapping = a.parentElement.closest(
            "a[href],[data-url],[data-copy-href]",
          );
          if (wrapping && links[refs.get(wrapping)]?.url === url) continue;
          refs.set(a, links.length);
          links.push({
            kind: citation
              ? "citation"
              : a.closest(adapter.search)
                ? "result"
                : "link",
            url,
            citation,
            label: a.innerText?.trim(),
            title:
              a.dataset.copyLabel || a.title || a.getAttribute("aria-label"),
          });
        }
        if (role === "assistant" && platform === "豆包") doubaoCards(n, links);
        if (role === "assistant" && platform === "腾讯元宝") {
          const cards = yuanbaoCards(n);
          // Repeated URLs may represent several cited cards. Compare before
          // deduplication and keep the URL list compact for replay.
          missingSources = Math.max(0, yuanbaoCount(n) - cards.length);
          const byId = new Map();
          for (const card of cards) {
            const url = clean(card.dataset.url);
            if (!url) continue;
            let i = links.findIndex((l) => l.url === url);
            if (i < 0) i = links.push({ url }) - 1;
            const link = links[i];
            link.kind = "citation";
            link.citation = true;
            link.title ||= card.querySelector("h4")?.innerText.trim() || "";
            const id = card.dataset.idx;
            if (/^\d{1,5}$/.test(id)) byId.set(id, byId.has(id) ? null : i);
          }
          for (const b of blocks) {
            for (const el of b.querySelectorAll(
              ".hyc-common-markdown__ref-list__trigger[data-idx-list]",
            )) {
              if (!rendered(el) || el.closest(ignored + ",pre,code,a"))
                continue;
              const indices = el.dataset.idxList
                .split(",")
                .map((id) => byId.get(id.trim()))
                .filter(Number.isInteger);
              if (indices.length) refs.set(el, [...new Set(indices)]);
            }
          }
        }
        const body = readBody(blocks, refs);
        const attribution =
          role === "assistant" && typeof collectorSearch !== "undefined"
            ? collectorSearch.attach(
                platform,
                n,
                blocks,
                links,
                refs,
                body.text,
              )
            : {};
        return {
          role,
          ...body,
          ...(platform === "Kimi" &&
            role === "assistant" &&
            refs.size && { tree: readBody(blocks, refs).tree }),
          ...attribution,
          links,
          ...(missingSources > 0 && { missingSources }),
        };
      })
      .filter((t) => t.text || t.links.length);
  }
  let session,
    timer,
    last = "",
    pending = [],
    error = "",
    busy = Promise.resolve();
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (
      !timer ||
      (taskId && !job) ||
      e.source !== window ||
      e.origin !== location.origin ||
      m?.source !== "GEO_PULSE_SSE"
    )
      return;
    if (job?.readingHistory && m.type !== "HISTORY") return;
    const strings = (v, limit = 30) =>
      Array.isArray(v)
        ? v
            .slice(0, limit)
            .filter((x) => typeof x === "string" && x.length <= 4096)
        : [];
    if (m.type === "HISTORY") {
      if (
        !job?.readingHistory ||
        globalThis.bclHistoryPage !== location.href ||
        job.history ||
        touched ||
        location.pathname !== job.path ||
        typeof m.matched !== "boolean"
      )
        return;
      const validText = (s) =>
        s &&
        s.length <= 500 &&
        !/^\s*[\[{]|(?:bearer\s|(?:token|cookie|password|secret|session|api[-_]?key|authorization)\s*[:=])/i.test(
          s,
        );
      const words = strings(m.queries, 60).filter(
        (s) => validText(s) && s.trim() !== job.prompt,
      );
      const labels =
        platform === "腾讯元宝"
          ? strings(m.summaries, 60).filter(
              (s) => searchLabel(s) && validText(s),
            )
          : [];
      job.history = {
        matched: m.matched,
        listMatched: m.listMatched === true,
        words,
        labels,
      };
      if (words.length || labels.length)
        pending.push({
          at: Date.now(),
          path: location.pathname,
          stream: "history",
          queries: words,
          summaries: labels,
          urls: [],
          results: [],
        });
      return;
    }
    if (
      job &&
      m.type === "SSE_CHUNK" &&
      m.isDoneToken &&
      typeof m.answerText === "string" &&
      m.answerText.trim()
    ) {
      // A logical completion can corroborate a stable DOM body. Never treat
      // SSE EOF as a complete answer or use page messages to submit a task.
      job.streamAnswer = true;
    }
    if (m.type === "BLOCKED") {
      blocked =
        "请求受限（" + String(m.status) + "），请检查页面并重新开启记录";
      return;
    }
    if (pending.length >= 500) return;
    const results = Array.isArray(m.results)
      ? m.results.slice(0, 40).flatMap((r) => {
          if (typeof r?.url !== "string" || !/^https?:/.test(r.url)) return [];
          const url = clean(r.url);
          return url
            ? [
                {
                  url,
                  ...(Number.isSafeInteger(r.rank) &&
                    r.rank > 0 && { rank: r.rank }),
                  title:
                    typeof r.title === "string" ? r.title.slice(0, 500) : "",
                  snippet:
                    typeof r.snippet === "string"
                      ? r.snippet.slice(0, 1200)
                      : "",
                },
              ]
            : [];
        })
      : [];
    const queries = strings(m.queries),
      summaries = strings(m.summaries),
      urls = strings(m.urls).map(clean).filter(Boolean);
    if (job && queries.some((q) => q.trim() && q.trim() !== job.prompt))
      job.hasQueries = true;
    if (job && platform === "腾讯元宝" && summaries.some(searchLabel)) {
      job.streamLabels = [
        ...new Set([
          ...(job.streamLabels || []),
          ...summaries.filter(searchLabel),
        ]),
      ].slice(0, 60);
    }
    if (
      job &&
      m.type === "SEARCH" &&
      (platform === "DeepSeek" || platform === "腾讯元宝")
    ) {
      job.streamUrls ??= new Set();
      job.streamQueries ??= new Set();
      for (const r of results)
        if (job.streamUrls.size < 2000) job.streamUrls.add(r.url);
      for (const q of queries)
        if (job.streamQueries.size < 300) job.streamQueries.add(q);
    }
    if (queries.length || urls.length || results.length || summaries.length)
      pending.push({
        at: Date.now(),
        path: location.pathname,
        stream: String(m.streamId || "").slice(0, 60),
        queries,
        ...(summaries.length && { summaries }),
        urls,
        results,
      });
  });
  let taskId,
    touched = false;
  for (const event of ["pointerdown", "keydown", "beforeinput"])
    document.addEventListener(
      event,
      (e) => {
        if (e.isTrusted) touched = true;
      },
      true,
    );
  // Account checks are local boolean observations. Do not log or transfer the
  // account name, avatar, conversation ids or any part of the browser session.
  const conversation = [
    user,
    assistant,
    "article",
    ".markdown",
    ".prose",
    ".ds-markdown",
    "[data-message-author-role]",
    "[contenteditable=true]",
  ].join(",");
  const outsideChat = (el) => visible(el) && !el.closest(conversation);
  const guestName = /游客|未登录|登录|注册|guest|log in|sign in|sign up/i;
  function loginVisible() {
    if (/^\/(?:sign[-_]?in|login|auth\/login)(?:\/|$)/i.test(location.pathname))
      return true;
    if (/^(?:Just a moment|请稍候|正在进行安全验证)/i.test(document.title))
      return true;
    const gate = [
      "#challenge-running",
      "#challenge-stage",
      "input[type=password]",
      "input[autocomplete=one-time-code]",
      adapter.guest,
    ]
      .filter(Boolean)
      .join(",");
    if ([...document.querySelectorAll(gate)].some(outsideChat)) return true;
    return [
      ...document.querySelectorAll(
        "a,button,[role=button],.user-info-container.user-area__main",
      ),
    ].some(
      (n) =>
        outsideChat(n) &&
        [n.getAttribute("aria-label"), n.innerText].some((label) =>
          /^(登录|登录注册|登录\s*[/／或]\s*注册|立即登录|注册并登录|log in|sign in|sign up)$/i.test(
            label?.trim(),
          ),
        ),
    );
  }
  function accountSignal() {
    if (adapter.account)
      for (const el of document.querySelectorAll(adapter.account)) {
        if (!outsideChat(el)) continue;
        const control = el.closest("button,[role=button]") || el;
        const label = (
          control.innerText ||
          control.getAttribute("aria-label") ||
          ""
        ).trim();
        if (!guestName.test(label) && (label || el.matches("img.user-avatar")))
          return "账户菜单";
      }
    const menu =
      '[data-testid="accounts-profile-button"],[data-testid="profile-button"],[data-testid="user-menu-button"],[data-testid="profile-menu-button"],[data-testid="user-profile-button"],[aria-label="Account"],[aria-label="账户"],[aria-label="个人资料"]';
    if (
      [...document.querySelectorAll(menu)].some(
        (n) => outsideChat(n) && !guestName.test(n.innerText),
      )
    )
      return "账户菜单";
    if (adapter.history) {
      for (const link of document.querySelectorAll("a[href]")) {
        if (
          link.origin !== location.origin ||
          !adapter.history.test(link.pathname) ||
          !outsideChat(link)
        )
          continue;
        if (
          link.closest(
            "nav,aside,[role=navigation],#flow_chat_sidebar,[class*=sidebar i],.yb-common-nav",
          )
        )
          return "个人会话列表";
        // DeepSeek also uses a drawer without a landmark or a stable class.
        if (platform === "DeepSeek" && !link.closest("main"))
          return "个人会话列表";
      }
    }
    return "";
  }
  function draftRoute() {
    return (
      (platform === "豆包" &&
        /^\/chat(?:\/local_[^/]+)?\/?$/.test(location.pathname)) ||
      (platform === "Kimi" &&
        /^\/chat\/p[0-9a-f]{7}-[0-9a-f-]+$/i.test(location.pathname))
    );
  }
  function recordFor(messages) {
    let page = location.origin + location.pathname;
    // Yuanbao may keep the assistant landing route in the address bar long
    // after the reply arrived. Only trust the id carried by this single reply.
    if (platform === "腾讯元宝" && messages[1]?.role === "assistant") {
      const agent = location.pathname.match(
        /^\/chat\/([a-zA-Z0-9-]+)\/?$/,
      )?.[1];
      const row = messageRows()?.[1];
      const id =
        row?.role === "assistant" &&
        row.el
          .getAttribute("data-conv-id")
          ?.match(/^([a-zA-Z0-9-]+)_\d+$/)?.[1];
      if (agent && id) page = location.origin + "/chat/" + agent + "/" + id;
    }
    return {
      session,
      taskId,
      platform,
      page,
      turns: messages,
    };
  }
  async function save() {
    // A managed tab may have been reused for another conversation. Do not
    // silently attach unrelated messages or a restored chat to this task.
    if (
      taskId &&
      (cancelled.has(taskId) || !job || job.id !== taskId || touched)
    )
      return;
    const record = recordFor(turns());
    if (
      taskId &&
      (record.turns[0]?.role !== "user" ||
        record.turns[0].text !== job.prompt ||
        record.turns.length > 2 ||
        (job.path && job.path !== location.pathname))
    )
      return;
    const key = JSON.stringify(record);
    if (!pending.length && !record.turns.length) return;
    if (!pending.length && key === last) return last;
    const evidence = pending.slice();
    if (
      !(await chrome.runtime.sendMessage({
        type: "snapshot",
        record: { ...record, at: Date.now(), evidence },
      }))
    )
      throw Error();
    pending.splice(0, evidence.length);
    last = key;
    error = "";
    return key;
  }
  function flush() {
    busy = busy.then(save).catch(() => {
      error = "保存失败，请检查磁盘空间或刷新页面";
    });
    return busy;
  }
  function deactivate() {
    attempt?.abort();
    receipt?.disconnect();
    clearInterval(timer);
    timer = null;
    window.dispatchEvent(new Event("bcl-patrol-stream-end"));
  }
  function stop() {
    deactivate();
    return flush();
  }
  window.addEventListener("pagehide", () => {
    if (timer) stop();
  });
  const documentId = crypto.randomUUID();
  let job,
    blocked = "";
  function guard() {
    const alert = [
      ...document.querySelectorAll("[role=alert],[role=dialog],dialog[open]"),
    ]
      .filter(visible)
      .map((n) => n.innerText)
      .join(" ");
    if (
      blocked ||
      [
        ...document.querySelectorAll(
          "iframe[src*=captcha],input[type=password]",
        ),
      ].some(visible) ||
      /登录|验证|频繁|限流|稍后再试|sign in|log in|captcha|too many|rate limit/i.test(
        alert,
      )
    )
      throw Error(blocked || "请检查登录、验证或限流提示");
    if (error) throw Error(error);
  }
  const generating = () =>
    [
      ...document.querySelectorAll(
        "[data-testid*=stop],button[aria-label*=停止],button[aria-label*=Stop],button[class*=stop],[data-conv-outputting=true]",
      ),
    ].some(visible);
  function visible(el) {
    return (
      el.isConnected &&
      !el.closest("[hidden],[inert],[aria-hidden=true]") &&
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      el.getClientRects().length > 0
    );
  }
  const editable = "textarea,[contenteditable]:not([contenteditable=false])";
  const composeArea =
    ".guidance-input-content,.chat-input,.chat-input-area,.chat-input-container,.composer,[data-testid=composer],[data-testid=chat-composer],[data-testid=chat_input_container],[data-role=composer]";
  const nonComposer =
    "nav,aside,article,dialog,search,[role=dialog],[role=navigation],[role=search],[role=searchbox],[role=comment],[role=log],[role=feed]";
  function labelOf(el) {
    return [
      "placeholder",
      "data-placeholder",
      "aria-placeholder",
      "aria-label",
      "title",
    ]
      .map((attr) => el.getAttribute(attr) || "")
      .join(" ")
      .trim();
  }
  function deepSeekArrow(el) {
    // The attachment and send buttons have the same role, but different icons.
    return (
      platform === "DeepSeek" &&
      [...el.querySelectorAll("svg path[d]")].some((path) =>
        /^M8\.3125 0\.(?:980206|981587)C8\.66/.test(
          path.getAttribute("d").trim().replace(/\s+/g, " "),
        ),
      )
    );
  }
  function deepSeekComposer(el) {
    if (
      platform !== "DeepSeek" ||
      !el.matches('textarea[name="search"]') ||
      !adapter.inputHint.test(el.placeholder) ||
      !/发送消息|发消息|提问|\b(?:message|ask)\b/i.test(el.placeholder)
    )
      return false;
    const area = composerScope(el);
    if (area.matches("body,main,[role=main]")) return false;
    return [...area.querySelectorAll("button,[role=button]")].some(
      (button) =>
        visible(button) &&
        button.closest("form") === el.closest("form") &&
        (deepSeekArrow(button) || button.matches(adapter.send.join(","))),
    );
  }
  function composerControl(el) {
    if (!visible(el) || el.closest(nonComposer)) return false;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    // Don't mistake a search/chat-history filter, feedback or comment widget
    // for a composer, even if it uses the same editor library or button label.
    // Yuanbao calls its chat widget a search bar. Only ignore these layout
    // tokens on its ancestors. Labels, search roles and actual filters win.
    const yuanbaoChat =
      platform === "腾讯元宝" &&
      el.matches(".ql-editor," + adapter.send.join(",")) &&
      el.closest(adapter.composer);
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      let layout = [n.id, n.getAttribute("class")].join(" ");
      if (yuanbaoChat && n !== el && n.closest("#searchbar-editor"))
        layout = layout.replace(
          /searchbar-editor|search-bar|searchContent/g,
          "",
        );
      const hints = [
        labelOf(n),
        layout,
        n.getAttribute("data-testid"),
        n === el && deepSeekComposer(el) ? "" : n.getAttribute("name"),
      ];
      if (
        /搜索|搜历史|查找|评论|留言|反馈|备注|search|comment|feedback|filter|reply-box/i.test(
          hints.join(" "),
        )
      )
        return false;
    }
    return true;
  }
  function markedArea(node) {
    const area = node.closest(
      composeArea + (adapter.composer ? "," + adapter.composer : ""),
    );
    // Kimi's .chat-input is only the text row. Its sibling owns Send.
    if (platform === "Kimi" && area?.matches(".chat-input"))
      return area.closest(adapter.composer) || area;
    return area;
  }
  function composerScope(editor) {
    const area = markedArea(editor.parentElement);
    const form = editor.closest("form");
    const marked = form && !form.contains(area) ? form : area;
    if (marked) return marked;
    // Legacy composers put the toolbar in a sibling row. Don't search the
    // entire application when the expected controls are missing.
    const root = editor.closest("[data-testid=chat_input_input]") || editor;
    const parent = root.parentElement;
    const row = parent.parentElement;
    if (!row || parent.matches("body,main,[role=main]")) return parent;
    const toolbar = row.querySelector(":scope > :is(.toolbar,[role=toolbar])");
    if (toolbar && !row.matches("body,main,[role=main]")) return row;
    if (parent.querySelector("button,[role=button]")) return parent;
    if (platform === "DeepSeek" || row.querySelector(adapter.send.join(",")))
      return row;
    return parent;
  }
  function editorNode() {
    function unique(controls) {
      if (controls.size > 1) throw Error("找到多个可见输入框，无法确认目标");
      const node = controls.values().next().value;
      if (adapter.inputHint) {
        const scope = composerScope(node);
        for (const other of scope.querySelectorAll(editable))
          if (
            other !== node &&
            eligible(other) &&
            composerScope(other) === scope
          )
            throw Error("同一发送区有多个输入框，无法确认目标");
      }
      return node;
    }
    function eligible(node) {
      if (node.parentElement.isContentEditable) return false;
      if (!adapter.inputHint) return visible(node);
      const placeholder = node.querySelector("[data-placeholder]");
      return (
        composerControl(node) &&
        !/搜索|评论|反馈|search|comment/i.test(
          placeholder ? labelOf(placeholder) : "",
        )
      );
    }
    for (const selector of adapter.input) {
      const controls = new Set();
      for (const root of document.querySelectorAll(selector)) {
        // On Doubao chat_input_input can be a wrapper, not the actual editor.
        const nodes = root.matches(editable)
          ? [root]
          : root.querySelectorAll(editable);
        for (const node of nodes) if (eligible(node)) controls.add(node);
      }
      if (controls.size) return unique(controls);
    }
    if (adapter.inputHint) {
      const branded = new Set(),
        prompted = new Set(),
        paired = new Set();
      for (const node of document.querySelectorAll(editable)) {
        if (!eligible(node)) continue;
        const placeholder = node.querySelector("[data-placeholder]");
        const hint =
          labelOf(node) + " " + (placeholder ? labelOf(placeholder) : "");
        if (adapter.inputHint.test(hint)) branded.add(node);
        else if (
          /发(?:送)?消息|输入(?:你的|您的)?(?:问题|消息|提问)|提问|问一问|问问|询问|对话输入|\b(?:ask|message|prompt)\b/i.test(
            hint,
          )
        )
          prompted.add(node);
        else if (
          (markedArea(node.parentElement) ||
            node.matches(
              ".ProseMirror,[data-lexical-editor=true],[role=textbox][aria-multiline=true]",
            )) &&
          localSend(node)
        )
          paired.add(node);
      }
      for (const group of [branded, prompted, paired])
        if (group.size) return unique(group);
    }
    throw Error("找不到可见的对话输入框，请检查平台页面是否改版或未加载完成");
  }
  function localSend(editor) {
    const scope = composerScope(editor);
    const form = editor.closest("form");
    const area = markedArea(editor.parentElement);
    const broad = scope.matches("body,main,[role=main]");
    const primary = new Set(),
      labelled = new Set();
    const selector = [
      ...adapter.send,
      "button,[role=button],[data-action=send],[data-chat-action=send]",
    ].join(",");
    for (const el of scope.querySelectorAll(selector)) {
      if (
        !composerControl(el) ||
        el.closest("a[href]," + editable) ||
        el.closest("form") !== form ||
        (el instanceof HTMLButtonElement && el.form !== form) ||
        markedArea(el) !== area ||
        (broad &&
          el.parentElement !== scope &&
          !el.matches(".send-button-container > .send-icon"))
      )
        continue;
      const action =
        el.getAttribute("data-action") || el.getAttribute("data-chat-action");
      const label =
        el.getAttribute("aria-label") ||
        el.getAttribute("title") ||
        el.innerText ||
        "";
      const meta = [
        labelOf(el),
        el.innerText,
        action,
        el.id,
        el.getAttribute("data-testid"),
        el.getAttribute("class"),
      ].join(" ");
      if (
        /附件|文件|上传|图片|语音|停止|重新发送|撤销|取消|保存|删除|attach|upload|voice|resend|stop|cancel|delete/i.test(
          meta,
        )
      )
        continue;
      if (deepSeekArrow(el) || adapter.send.some((s) => el.matches(s)))
        primary.add(el);
      else if (
        (broad && editor.parentElement !== scope) ||
        (scope === editor.parentElement.parentElement &&
          !area &&
          !form &&
          !el.closest(".toolbar,[role=toolbar]"))
      )
        continue;
      else if (
        action === "send" ||
        /^(?:发送(?:消息|问题|提问)?|提交问题|send(?: message| prompt| question)?)(?:\s*[（(](?:enter|回车)[）)])?$/i.test(
          label.trim(),
        ) ||
        /^(?:(?:chat|composer|prompt)[-_])?send(?:[-_](?:button|btn|message))?$/i.test(
          el.getAttribute("data-testid") || "",
        ) ||
        el.matches(
          "button.send-button,button.send-btn,[role=button].send-button",
        )
      )
        labelled.add(el);
    }
    const choices = primary.size ? primary : labelled;
    if (choices.size > 1) throw Error("当前输入区有多个发送按钮，无法确认目标");
    return choices.values().next().value;
  }
  function sendNode(editor) {
    if (adapter.inputHint) {
      const control = localSend(editor);
      if (!control)
        throw Error("当前输入区找不到发送按钮，请确认页面是否已识别草稿");
      return control;
    }
    const choices = [
      ...adapter.send,
      'button[aria-label="发送"],button[aria-label="发送消息"],button[aria-label="Send"],button[aria-label="Send prompt"]',
    ];
    const form = editor.closest("form");
    for (const selector of choices) {
      const nodes = [...document.querySelectorAll(selector)].filter(
        (el) =>
          visible(el) && (!el.closest("form") || el.closest("form") === form),
      );
      if (nodes.length > 1) throw Error("找到多个发送按钮，无法确认目标");
      if (nodes.length === 1) return nodes[0];
    }
    if (form) {
      const buttons = [...form.querySelectorAll("button[type=submit]")].filter(
        visible,
      );
      if (buttons.length === 1) return buttons[0];
    }
    throw Error("找不到发送按钮，请确认页面是否已识别草稿");
  }
  function unavailable(node) {
    return !!node.closest(
      ":disabled,[disabled],[aria-disabled=true],.disabled,[class*=_disabled__],[class*=--disabled],.is-disabled,[data-disabled=true]",
    );
  }
  function inspect(input, prompt) {
    const plain = input instanceof HTMLTextAreaElement;
    const value = (plain ? input.value : input.textContent).trim();
    // Only inspect attachments inside this composer. A file selected in
    // another part of the page is unrelated. Preserve noneditable embeds.
    const scope = adapter.inputHint
      ? composerScope(input)
      : (input.closest("form,.guidance-input-content") ?? input.parentElement);
    const attachment =
      !!input.querySelector(
        "img,video,audio,canvas,[contenteditable=false]:not([aria-hidden=true]):not(.ProseMirror-widget):not([data-placeholder])",
      ) ||
      [...scope.querySelectorAll("input[type=file]")].some(
        (el) => el.files?.length,
      ) ||
      !!scope.querySelector(
        '[data-testid="attachment-preview"],[data-testid="file-preview"]',
      );
    return {
      kind: plain ? "textarea" : "contenteditable",
      draftLength: value.length,
      sameDraft: !!value && value === prompt,
      focused: input === document.activeElement,
      attachment,
      disabled: unavailable(input),
      readOnly:
        !!input.readOnly ||
        input.getAttribute("aria-readonly") === "true" ||
        (!plain && !input.isContentEditable),
    };
  }
  function draftIssue(state) {
    if (state.attachment) return "输入框已有附件或嵌入内容，未改动";
    if (state.sameDraft) return "草稿已包含本题，请先核实是否发过，未重发";
    if (state.draftLength)
      return "已有草稿（" + state.draftLength + " 字），未改动";
    if (state.disabled) return "输入框被平台禁用";
    if (state.readOnly) return "输入框处于只读状态";
    return "";
  }
  function writeDraft(input, m) {
    if (input instanceof HTMLTextAreaElement) {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set.call(input, m.prompt);
    } else {
      if (input.matches("[data-lexical-editor=true]")) {
        // Lexical can intercept a paste and update its internal editor state.
        // No OS clipboard read/write. An intercepted event must not be replayed.
        if (!input.textContent.trim()) {
          input.focus({ preventScroll: true });
          const range = document.createRange();
          range.selectNodeContents(input.querySelector(":scope > p") || input);
          range.collapse(true);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
        const data = new DataTransfer();
        data.setData("text/plain", m.prompt);
        if (
          !input.dispatchEvent(
            new ClipboardEvent("paste", {
              bubbles: true,
              cancelable: true,
              clipboardData: data,
            }),
          )
        )
          return;
      }
      // Preserve the paragraph and widget structure used by ProseMirror/Quill.
      const paragraph = input.querySelector(":scope > p") ?? input;
      paragraph.prepend(document.createTextNode(m.prompt));
    }
    input.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: m.prompt,
      }),
    );
  }
  let receipt, attempt;
  const cancelled = new Set();
  function progress(m, stage, received = false) {
    if (!m.managed || cancelled.has(m.id)) return;
    chrome.runtime
      .sendMessage({ type: "progress", id: m.id, documentId, stage, received })
      .catch(() => {});
  }
  function watchReceipt(m) {
    receipt?.disconnect();
    let firstReceipt = false;
    const check = () => {
      if (!timer || job?.id !== m.id || touched) {
        receipt.disconnect();
        return;
      }
      // Doubao can render the question while still on /chat/local_*. A
      // subsequent replaceState may have no associated DOM mutation.
      if (firstReceipt && draftRoute()) return;
      const question = turns()[0];
      if (question?.role !== "user" || question.text !== m.prompt) return;
      if (!firstReceipt) progress(m, "页面已显示本题，等待回答", true);
      firstReceipt = true;
      if (!draftRoute()) {
        if (platform === "豆包") job.path ??= location.pathname;
        receipt.disconnect();
      }
      flush();
    };
    const observer = new MutationObserver(check);
    const nav = window.navigation;
    receipt = {
      disconnect() {
        observer.disconnect();
        nav?.removeEventListener("currententrychange", check);
      },
    };
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    nav?.addEventListener("currententrychange", check);
    check();
  }
  async function authorize(m, signal) {
    let cancel;
    const stopped = new Promise((resolve) => {
      cancel = () => resolve(false);
    });
    signal.addEventListener("abort", cancel, { once: true });
    try {
      return await Promise.race([
        stopped,
        chrome.runtime.sendMessage({
          type: "authorizeClick",
          id: m.id,
          documentId,
        }),
      ]);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  function changeOrTimeout(signal) {
    return new Promise((resolve) => {
      const observer = new MutationObserver(done);
      const timeout = setTimeout(done, 400);
      function done() {
        clearTimeout(timeout);
        observer.disconnect();
        signal.removeEventListener("abort", done);
        resolve();
      }
      signal.addEventListener("abort", done, { once: true });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["disabled", "aria-disabled"],
      });
    });
  }
  async function submit(m, signal) {
    const deadline = Math.min(m.expires ?? Infinity, Date.now() + 12000);
    const count = turns().length;
    if (m.managed && count) throw Error("目标页已有对话");
    let editor,
      rewritten = false,
      candidate,
      since,
      reason;
    function verify() {
      if (!timer || signal.aborted || cancelled.has(m.id))
        throw Error("已取消本次发送");
      if (Date.now() >= deadline)
        throw Error((reason || "发送许可已过期") + "（等待超时）");
      if (m.managed) {
        if (taskId !== m.id) throw Error("任务页与当前任务不一致");
        if (touched) throw Error("已检测到人工操作，停止发送");
        if (loginVisible()) throw Error("页面提示需要登录");
      }
      guard();
      if (
        m.path !== location.pathname ||
        turns().length !== count ||
        generating()
      )
        throw Error("对话或生成状态变化");
    }
    function advance(text) {
      if (reason !== text) progress(m, text);
      reason = text;
    }
    while (true) {
      verify();
      let live;
      try {
        live = editorNode();
      } catch (e) {
        advance(e.message);
      }
      let ready;
      if (live) {
        const state = inspect(live, m.prompt);
        if (
          state.attachment ||
          (state.draftLength && (!editor || !state.sameDraft))
        ) {
          if (editor && state.draftLength && !state.sameDraft)
            throw Error("草稿已变化，保留原文");
          throw Error(draftIssue(state));
        }
        // The platform can autofocus a newly-created empty editor. Focus alone
        // does not establish a user edit on a managed page.
        if (!m.managed && state.focused && document.hasFocus())
          throw Error("输入框正在使用");
        if (state.disabled || state.readOnly)
          advance(state.disabled ? "输入框被平台禁用" : "输入框只读");
        else if (!editor || live !== editor) {
          const first = !editor;
          editor = live;
          candidate = null;
          if (!state.draftLength && (first || (m.managed && !rewritten))) {
            if (!first) rewritten = true;
            advance(first ? "正在写入问题" : "输入框已重建，正在核验草稿");
            writeDraft(live, m);
            continue;
          }
        }
        if (!state.disabled && !state.readOnly) {
          if (state.sameDraft) {
            try {
              ready = sendNode(live);
            } catch (e) {
              advance(e.message);
            }
            if (ready && unavailable(ready)) {
              advance("等待平台启用发送按钮");
              ready = null;
            }
          } else advance("编辑器未保留题目，等待页面更新");
        }
      }
      if (ready && ready === candidate && Date.now() - since >= 350) {
        advance("核对任务和发送按钮");
        if (m.managed) {
          const ok = await authorize(m, signal);
          if (ok !== true) throw Error("任务已暂停或取消，未获得发送许可");
        }
        verify();
        const final = editorNode(),
          state = inspect(final, m.prompt);
        if (
          !state.sameDraft ||
          state.attachment ||
          state.disabled ||
          state.readOnly ||
          final !== editor
        )
          throw Error("最终核验未通过，编辑器或草稿已变化");
        if (sendNode(final) !== ready || unavailable(ready))
          throw Error("发送按钮已变化，请核实草稿");
        job = { id: m.id, count, prompt: m.prompt, clickedAt: Date.now() };
        if (ready instanceof HTMLElement) ready.click();
        else
          ready.dispatchEvent(
            new MouseEvent("click", { bubbles: true, cancelable: true }),
          );
        advance("已点击发送，等待页面回显");
        if (m.managed) watchReceipt(m);
        return { waiting: true };
      }
      if (candidate !== ready) {
        candidate = ready;
        since = Date.now();
      }
      await changeOrTimeout(signal);
    }
  }
  async function run(m) {
    if (m.documentId !== documentId || !timer)
      throw Error("页面已更换或记录已关闭");
    guard();
    if (m.op === "send") {
      if (attempt || job) throw Error("已在处理或已尝试发送，未重发");
      attempt = new AbortController();
      try {
        return await submit(m, attempt.signal);
      } finally {
        attempt = null;
      }
    }
    if (job?.id !== m.id) throw Error("无法确认提交状态");
    if (m.managed && touched) throw Error("任务页已被接管，请核实");
    let current = turns(),
      fresh = current.slice(job.count);
    if (job.path && job.path !== location.pathname)
      throw Error("任务期间切换了对话");
    if (!fresh.length) {
      // Visibility-gated renderers may not mount a transcript at all while
      // hidden. The worker owns the configurable timeout and the click grant.
      if (job.clickedAt && Date.now() - job.clickedAt >= 30000) {
        if (loginVisible())
          throw Error("页面要求登录或验证，请核实原任务，未重发");
        return { waiting: true, delayed: true, hidden: document.hidden };
      }
      return { waiting: true };
    }
    if (
      fresh[0].role !== "user" ||
      fresh[0].text.trim() !== job.prompt ||
      fresh.length > 2
    )
      throw Error("对话内容与任务不一致");
    if (
      fresh[1]?.role !== "assistant" ||
      !fresh[1].text ||
      generating() ||
      !confirmedDoubaoAnswer()
    ) {
      delete job.key;
      progress(m, "页面已显示本题，等待回答生成结束", true);
      // Some hidden tabs mount just the question. Only try the same
      // once-per-task wakeup if there is no answer or active generation.
      if (
        m.managed &&
        document.hidden &&
        job.clickedAt &&
        Date.now() - job.clickedAt >= 60000 &&
        !fresh[1]?.text &&
        !generating()
      ) {
        if (loginVisible())
          throw Error("页面要求登录或验证，请核实原任务，未重发");
        return {
          waiting: true,
          delayed: true,
          answerDelayed: true,
          hidden: true,
        };
      }
      return { waiting: true };
    }
    if (
      /请求过于频繁|达到.*上限|too many requests|rate limit exceeded|出错了/i.test(
        fresh[1].text.slice(0, 120),
      )
    )
      throw Error("平台返回异常，请检查回答");
    if (
      m.managed &&
      typeof collectorSearch !== "undefined" &&
      adapter.inputHint
    ) {
      const turn = messageRows()?.[1]?.el;
      if (!turn) return { waiting: true };
      const path = location.pathname;
      const deadline = performance.now() + 2500;
      // Each step is gated by the same untouched task and prompt. Background
      // timers may be throttled; return control to the worker between checks.
      let detail;
      do {
        if (!timer || cancelled.has(m.id) || job?.id !== m.id || touched)
          throw Error("任务页已被接管或采集已取消");
        if (
          location.pathname !== path ||
          messageRows()?.[1]?.el !== turn ||
          turns()[0]?.text !== m.prompt ||
          generating()
        )
          return { waiting: true };
        guard();
        if (job.history && !job.reportedHistory) {
          const { matched, listMatched, words, labels } = job.history;
          job.reportedHistory = true;
          const evidence = [
            words.length && "检索词 " + words.length + " 条",
            labels.length && "搜索摘要 " + labels.length + " 条",
          ]
            .filter(Boolean)
            .join("，");
          progress(
            m,
            evidence
              ? (listMatched ? "已核对整组结果网址，" : "已核对原对话，") +
                  evidence
              : matched
                ? "原对话未提供可确认的检索词，继续核对页面"
                : "未匹配到检索字段，继续核对页面",
            true,
          );
        }
        detail = collectorSearch.sample(
          platform,
          turn,
          clean,
          true,
          (stage) => progress(m, stage, true),
          job.history?.labels ?? job.streamLabels,
        );
        if (
          platform === "腾讯元宝" &&
          !job.openedSources &&
          (!detail?.waiting || performance.now() >= deadline) &&
          turn.getAttribute("data-conv-id")
        ) {
          const controls = [
            ...turn.querySelectorAll('[data-toolbar-type="citation"]'),
          ].filter(
            (el) =>
              el instanceof HTMLElement &&
              visible(el) &&
              !el.closest(
                outsideTranscript +
                  ",.hyc-content-md,.markdown-body,pre,code,a,[role=link],.agent-dialogue-references__item,:disabled,[aria-disabled=true]",
              ) &&
              !el.querySelector("a[href],[role=link],input,textarea") &&
              el.getAttribute("aria-expanded") !== "true",
          );
          const n = yuanbaoCards(turn).length;
          if (controls.length === 1 && (!n || n < yuanbaoCount(turn))) {
            job.openedSources = true;
            controls[0].click();
            progress(m, "已收到回答，正在核对引用来源", true);
            continue;
          }
        }
        const waitDrawer =
          platform === "腾讯元宝" &&
          job.openedSources &&
          yuanbaoCount(turn) > yuanbaoCards(turn).length;
        if ((!detail?.waiting && !waitDrawer) || performance.now() >= deadline)
          break;
        await new Promise((resolve) => setTimeout(resolve, 300));
      } while (true);
      current = turns();
      fresh = current.slice(job.count);
      if (
        fresh.length !== 2 ||
        fresh[0].text !== m.prompt ||
        !fresh[1]?.text ||
        messageRows()?.[1]?.el !== turn
      )
        return { waiting: true };
      if (
        platform === "Kimi" &&
        job.readingHistory &&
        !job.requestedHistory &&
        detail?.complete
      ) {
        job.requestedHistory = true;
        window.dispatchEvent(new Event("bcl-history-read"));
        // The observer posts the result asynchronously. Never finalize
        // this task in the same tick that requested the extra evidence.
        if (job.key) return { waiting: true };
      }
      if (detail && !detail.complete && !job.searchWait) {
        job.searchWait = true;
        progress(m, "已收到回答，正在核对搜索结果与引用", true);
      }
      // A second disclosure can still be settling when the text has been
      // unchanged for a full interval. Do not close that page mid-expansion.
      if (
        platform === "腾讯元宝" &&
        detail?.waiting &&
        job.key &&
        !job.waitedForSummary
      ) {
        job.waitedForSummary = true;
        progress(m, "搜索分组仍在展开，下一轮核实摘要", true);
        return { waiting: true };
      }
    }
    if (m.managed && draftRoute()) {
      progress(m, "已收到回答，等待平台分配正式会话地址", true);
      await flush();
      guard();
      return { waiting: true };
    }
    const key = JSON.stringify(fresh[1]);
    job.path = location.pathname;
    if (job.key !== key) {
      job.key = key;
      job.since = Date.now();
      progress(m, "已读取回答，正在确认内容稳定", true);
      await flush();
      guard();
      return { waiting: true };
    }
    if (Date.now() - job.since < m.stable * 1000) return { waiting: true };
    // The queue can be busy writing an earlier snapshot, and SPA navigation
    // or a newer answer can arrive while storage is acknowledging this one.
    const record = recordFor(current);
    const expected = JSON.stringify(record);
    let saved = await flush();
    if (pending.length && job?.id === m.id && !touched && !cancelled.has(m.id))
      saved = await flush();
    guard();
    if (cancelled.has(m.id) || !timer || job?.id !== m.id)
      throw Error("采集已取消");
    if (m.managed && touched) throw Error("任务页已被接管，请核实");
    if (job.path !== location.pathname) throw Error("保存期间切换了对话");
    if (
      !saved ||
      pending.length ||
      saved !== expected ||
      JSON.stringify(recordFor(turns())) !== expected ||
      generating() ||
      !confirmedDoubaoAnswer()
    ) {
      delete job.key;
      progress(m, "保存期间页面发生变化，等待重新核验", true);
      return { waiting: true };
    }
    receipt?.disconnect();
    const search = fresh[1].search;
    // The Kimi search tool and Yuanbao action titles sometimes exist only
    // on the saved conversation. The worker verifies its own checkpoint.
    const needsHistory =
      m.managed &&
      !m.recheckPage &&
      search &&
      (search.results.length > 0 || search.expected > 0) &&
      ((platform === "Kimi" && !job.hasQueries && !search.queries?.length) ||
        (platform === "腾讯元宝" &&
          !search.summaries?.some(searchLabel) &&
          !search.complete));
    if (job.streamUrls && m.managed) {
      const page = new Set((search?.results || []).map((r) => r.url));
      const matched = [...page].filter((url) => job.streamUrls.has(url)).length;
      progress(
        m,
        "对话流 · 检索词 " +
          job.streamQueries.size +
          " 条 · 独立网址 " +
          job.streamUrls.size +
          " 条 · 匹配原页 " +
          matched +
          "/" +
          page.size +
          " 条",
        true,
      );
    }
    job = null;
    return {
      done: true,
      path: location.pathname,
      // The address bar can still show Yuanbao's assistant landing page.
      // The exact reply saved above carries the canonical conversation ID.
      ...(needsHistory && {
        needsHistory: true,
        historyPath: new URL(record.page).pathname,
      }),
      ...(search && {
        resultCount: search.results.length,
        expected: search.expected,
        incomplete: !search.complete || !!fresh[1].missingSources,
      }),
    };
  }
  if (platform === "豆包" || platform === "DeepSeek") {
    window.organicPatrolBusy = () => !!(timer || attempt || job || taskId);
  }
  chrome.runtime.onMessage.addListener((m, s, reply) => {
    if (m?.op && m.platform != null && m.platform !== platform) {
      reply(false);
      return;
    }
    if (window.organicSession?.isBusy() &&
        (m === "start" || m === "stop" || ["begin", "send", "recover", "check"].includes(m?.op))) {
      reply(false);
      return;
    }
    if (m?.op === "cancel") {
      if (m.documentId !== documentId || m.id !== taskId) {
        reply(false);
        return;
      }
      cancelled.add(m.id);
      deactivate();
      pending = [];
      reply({ cancelled: true, clicked: job?.id === m.id });
      return;
    }
    if (m?.id && cancelled.has(m.id)) {
      reply(false);
      return;
    }
    if (m?.op === "recover") {
      const history = turns();
      if (
        m.recheckPage &&
        m.platform === platform &&
        m.page === m.recheckPage &&
        location.origin + location.pathname === m.page &&
        !touched &&
        !loginVisible() &&
        (!history.length ||
          (history[0].role === "user" &&
            history[0].text === m.prompt &&
            history.length <= 2 &&
            !history[1]?.text))
      ) {
        reply({
          loading: true,
          loadingDocument: documentId,
          hidden: document.hidden,
        });
        return;
      }
      if (
        platform !== m.platform ||
        draftRoute() ||
        location.origin + location.pathname !== m.page ||
        history.length > 2 ||
        (m.recheckPage &&
          (m.recheckPage !== m.page ||
            history[1]?.role !== "assistant" ||
            !history[1]?.text)) ||
        history[0]?.role !== "user" ||
        history[0].text !== m.prompt ||
        touched ||
        loginVisible()
      ) {
        reply(false);
        return;
      }
      if (!timer) {
        session = crypto.randomUUID();
        taskId = m.id;
        timer = setInterval(flush, m.seconds * 1000);
      }
      job = { id: m.id, count: 0, prompt: m.prompt, path: location.pathname };
      if (m.recheckPage && m.managed) {
        job.readingHistory = true;
        if (platform !== "Kimi")
          window.dispatchEvent(new Event("bcl-history-read"));
      }
      reply({ documentId, path: location.pathname });
      return;
    }
    if (m === "probe" || m?.op === "probe") {
      let login = loginVisible(),
        editor,
        reason = "";
      try {
        guard();
      } catch (e) {
        login = true;
        reason = e.message;
      }
      if (!reason && login) reason = "页面提示登录或安全验证";
      try {
        editor = inspect(editorNode(), m.prompt);
        reason ||= draftIssue(editor);
      } catch (e) {
        reason ||= e.message;
      }
      const signal = login ? "" : accountSignal();
      reply({
        editor,
        reason,
        ready:
          !!editor &&
          (!adapter.inputHint || (!editor.readOnly && !editor.disabled)),
        platform,
        documentId,
        touched,
        login,
        empty: !hasTranscript(),
        account: Boolean(signal),
        signal,
      });
      return;
    }
    if (["begin", "end"].includes(m?.op)) {
      if (m.documentId !== documentId) {
        reply(false);
        return;
      }
      if (m.op === "begin") {
        if (hasTranscript() || loginVisible() || touched) {
          reply(false);
          return;
        }
        taskId = m.id;
        m = "start";
      } else m = "stop";
    }
    if (m?.op === "cadence") {
      if (timer) {
        clearInterval(timer);
        timer = setInterval(flush, m.seconds * 1000);
      }
      reply(true);
      return;
    }
    if (m?.op === "release") {
      if (job?.id === m.id) job = null;
      reply(true);
      return;
    }
    if (m?.op === "send" || m?.op === "check") {
      run(m).then(reply, (e) =>
        reply({
          error: e.message,
          unsent: m.op === "send" && !job && !attempt,
          visibility: document.visibilityState,
        }),
      );
      return true;
    }
    if (!["status", "start", "stop"].includes(m)) return;
    if (m === "start" && !timer) {
      job = null;
      blocked = "";
      session = crypto.randomUUID();
      last = "";
      timer = setInterval(flush, 30000);
      const current = timer;
      chrome.runtime
        .sendMessage({ type: "cadence" })
        .then((seconds) => {
          if (timer === current && seconds) {
            clearInterval(timer);
            timer = setInterval(flush, seconds * 1000);
          }
        })
        .catch(() => {});
      window.dispatchEvent(new Event("bcl-patrol-stream-begin"));
      flush();
    }
    (m === "stop" ? stop() : busy).then(() =>
      reply({
        platform,
        documentId,
        path: location.pathname,
        active: !!timer,
        hidden: document.hidden,
        touched,
        taskId,
        error: error || blocked,
      }),
    );
    return true;
  });
})();
