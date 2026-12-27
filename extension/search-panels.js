// This file only reads the final reply and the search/attribution UI. It never
// clicks a result, submits a form, or treats model prose as a search query.
const collectorSearch = (() => {
  const states = new WeakMap();
  const shown = (el) =>
    !!el?.isConnected &&
    !!el.getClientRects().length &&
    el.checkVisibility({ visibilityProperty: true }) &&
    !el.closest(
      "nav,form,pre,code,[hidden],[inert],[aria-hidden=true],[contenteditable=true]",
    );
  function once(state, key, el, allow) {
    if (
      !allow ||
      state.clicked.has(key) ||
      !shown(el) ||
      !(el instanceof HTMLElement) ||
      el.closest(
        "a,[role=link],:disabled,[aria-disabled=true],.markdown,.ds-markdown,[data-url]",
      ) ||
      el.querySelector("a[href],input,select,textarea,[role=link]")
    )
      return false;
    state.clicked.add(key);
    el.click();
    return true;
  }
  function readDeepSeek(turn, state, clean, allow) {
    const scope = turn.closest(".ds-message") || turn;
    const body =
      scope.querySelector(".ds-assistant-message-main-content") ||
      scope.querySelector(".ds-markdown");
    const triggers = [...scope.querySelectorAll("span")].filter(
      (el) =>
        !el.children.length &&
        !el.closest(".ds-markdown,.markdown,a,[role=link],aside") &&
        (!scope.matches(".ds-message") ||
          el.closest(".ds-message") === scope) &&
        shown(el) &&
        /^(?:搜索到\s*|已搜索\s*)?\d{1,4}\s*(?:个网页|个页面|web pages?|results?)$/i.test(
          el.innerText.trim(),
        ),
    );
    // Per-search counts overlap. Only the footer gives the aggregate count.
    const steps = triggers.filter((e) =>
      /^(搜索到|已搜索)/.test(e.innerText.trim()),
    );
    const bottom = triggers.find(
      (e) =>
        body &&
        !steps.includes(e) &&
        body.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const trigger = bottom || (steps.length === 1 ? steps[0] : null);
    if (!trigger && !steps.length) return null;
    const expected = trigger ? Number(trigger.innerText.match(/\d+/)[0]) : null;
    const labels = steps.map((e) => e.innerText.trim());
    // The reader deduplicates equal strings. Keep repeated counts distinct.
    const summaries = labels.map((label, i) =>
      labels.indexOf(label) === labels.lastIndexOf(label)
        ? label
        : "第 " + (i + 1) + " 次 · " + label,
    );
    const results = [];
    // Search is a portal outside the transcript. Trust it only after opening it
    // ourselves on the matched, single-answer job. The page can show other lists.
    if (state.clicked.has("ds")) {
      for (const a of document.querySelectorAll(
        "a[href]:has(.search-view-card__title)",
      )) {
        if (!shown(a) || a.closest(".ds-message")) continue;
        const url = clean(a.href);
        const rank = Number(
          a.querySelector(".ds-markdown-cite")?.innerText.trim(),
        );
        const title = a
          .querySelector(".search-view-card__title")
          .innerText.trim();
        if (
          !url ||
          !title ||
          !Number.isInteger(rank) ||
          rank < 1 ||
          rank > expected
        )
          continue;
        results.push({
          url,
          title,
          rank,
          snippet:
            a.querySelector(".search-view-card__snippet")?.innerText.trim() ||
            "",
        });
      }
    } else if (
      expected &&
      !document.querySelector(".search-view-card__title")
    ) {
      once(state, "ds", trigger, allow);
    }
    results.sort((a, b) => a.rank - b.rank);
    const complete =
      results.length === expected && results.every((r, i) => r.rank === i + 1);
    return {
      kind: "搜索结果",
      queries: [],
      summaries,
      expected,
      results,
      complete,
      waiting: !complete,
    };
  }
  function readKimi(turn, state, clean, allow) {
    const ref = turn.querySelector(".segment-assistant-actions .ref-action");
    if (
      ref &&
      !state.clicked.has("ref") &&
      !document.querySelector(".side-panel .sites")
    ) {
      once(state, "ref", ref, allow);
    }
    if (state.clicked.has("ref")) {
      const items = [
        ...document.querySelectorAll(".side-panel .sites a.site-item[href]"),
      ].filter(shown);
      const cards = items.flatMap((el) => {
        const url = clean(el.href);
        const title = el.querySelector(".site-title")?.innerText.trim();
        const site = el.querySelector(".site-name")?.innerText.trim();
        return url && title ? [{ url, title, site }] : [];
      });
      if (cards.length >= (state.cards?.length || 0)) state.cards = cards;
      const label = items[0]
        ?.closest(".side-panel")
        ?.querySelector(".generic-header__title")?.innerText;
      const num = label?.match(/(\d+)\s*$/);
      if (num) state.refCount = Number(num[1]);
    }
    const inProcess = (el) =>
      shown(el) &&
      !el.closest(
        ".markdown,.process-flow__entry.is-body-text,.segment-assistant-actions,.side-panel,aside,dialog,[role=dialog],[role=menu]",
      ) &&
      (!turn.matches(".segment-assistant") ||
        el.closest(".segment-assistant") === turn);
    const toggle = turn.querySelector("button.process-flow__header");
    if (
      toggle?.getAttribute("aria-expanded") === "false" &&
      inProcess(toggle) &&
      !toggle.form &&
      /思考|过程|工具|thinking process|tool calls/i.test(
        toggle.innerText + " " + toggle.getAttribute("aria-label"),
      )
    )
      once(state, "process", toggle, allow);
    // Newer layouts add one disclosure for each tool-call segment. Its
    // sibling web-search group may be mounted only on the next render.
    const segments = [
      ...turn.querySelectorAll(
        ".process-flow__segment-content > button.process-segment-header",
      ),
    ];
    let expanding = false;
    for (const [i, header] of segments.entries()) {
      if (
        inProcess(header) &&
        !header.form &&
        header.getAttribute("aria-expanded") === "false" &&
        /^(?:expand tool calls|展开工具调用)$/i.test(
          header.getAttribute("aria-label")?.trim() || "",
        ) &&
        once(state, "segment" + i, header, allow)
      )
        expanding = true;
    }
    const groups = [
      ...turn.querySelectorAll(".toolcall-container.toolcall-web_search"),
    ].filter(inProcess);
    const results = [];
    const segmentIndices = new Map();
    let expected = 0,
      known = true,
      confirmed = groups.length > 0 && !expanding;
    for (const group of groups) {
      // Two segments may render in reverse order. Keep the click and count
      // bound to each segment even if an earlier group mounts later.
      const parent = group.closest(".process-flow__segment-content");
      const segment = segments.findIndex((el) => el.parentElement === parent);
      const local = segmentIndices.get(segment) || 0;
      segmentIndices.set(segment, local + 1);
      const i = segment + ":" + local;
      const button = group.querySelector(".toolcall-trigger[role=button]");
      const count = button?.innerText.match(
        /(\d{1,4})\s*(?:web pages?|results?|个网页|个结果|条结果|篇资料)/i,
      );
      if (count) state.counts[i] = Number(count[1]);
      const n = state.counts[i];
      if (n == null) {
        confirmed = false;
        known = false;
      }
      if (
        button?.getAttribute("aria-expanded") === "false" &&
        count &&
        inProcess(button)
      )
        once(state, "web" + i, button, allow);
      const rows = [
        ...group.querySelectorAll("a.search-tool-detail-item[href]"),
      ].filter(shown);
      const base = expected;
      if (n !== rows.length) confirmed = false;
      for (const [k, a] of rows.entries()) {
        const url = clean(a.href),
          title = a
            .querySelector(".search-tool-detail-title")
            ?.innerText.trim();
        if (url && title)
          results.push({ url, title, rank: base + k + 1, snippet: "" });
        else confirmed = false;
      }
      expected += n ?? rows.length;
    }
    const waiting =
      state.clicked.has("ref") &&
      (!state.cards?.length || state.refCount > state.cards.length);
    if (!groups.length && !ref && !state.clicked.has("process") && !expanding)
      return null;
    return {
      kind: "搜索结果",
      queries: [],
      summaries: [],
      results,
      expected: groups.length && known ? expected : null,
      complete: confirmed && results.length === expected,
      waiting: !confirmed || waiting,
    };
  }
  function sample(platform, turn, clean, allow, report, labels) {
    if (!turn?.isConnected) return null;
    let state = states.get(turn);
    if (!state)
      states.set(turn, (state = { clicked: new Set(), counts: [], cards: [] }));
    const data =
      platform === "Kimi"
        ? readKimi(turn, state, clean, allow)
        : platform === "DeepSeek"
          ? readDeepSeek(turn, state, clean, allow)
          : collectCnSearch(platform, turn, clean, allow, report, labels);
    if (data) {
      const { waiting, ...search } = data;
      if (!state.search?.complete || search.complete) state.search = search;
    }
    return data;
  }
  function base(url, keepHash = false) {
    const u = new URL(url);
    if (!keepHash) u.hash = "";
    u.searchParams.delete("f_link_type");
    return u.href;
  }
  function pseudo(el) {
    const content = getComputedStyle(el, "::before").content;
    try {
      return JSON.parse(content) || "";
    } catch {
      return "";
    }
  }
  // Match DOM text on both sides of a citation against the exact exported
  // text. Invisible markers (e.g. PDF badges) may have no innerText at all.
  function locationOf(el, blocks, text) {
    const block = blocks.find((x) => x.contains(el));
    if (!block || !text) return;
    const range = document.createRange();
    range.selectNodeContents(block);
    range.setEndBefore(el);
    const before = range.toString().replace(/\s/g, "");
    const index = [],
      chars = [];
    for (let i = 0; i < text.length; i++)
      if (!/\s/.test(text[i])) {
        index.push(i);
        chars.push(text[i]);
      }
    const compact = chars.join("");
    let pos = 0;
    if (before) {
      // Use the longest matching suffix to cope with display-only UI text.
      const tail = before.slice(-100);
      pos = -1;
      for (let n = tail.length; n >= Math.min(6, tail.length); n--) {
        const part = tail.slice(-n),
          start = compact.indexOf(part);
        if (start >= 0 && compact.lastIndexOf(part) === start) {
          pos = start + n;
          break;
        }
      }
      if (pos < 0) return;
    } else if (block !== blocks[0]) {
      const first = block.innerText.replace(/\s/g, "").slice(0, 50);
      if (!first || compact.indexOf(first) !== compact.lastIndexOf(first))
        return;
      pos = compact.indexOf(first);
      if (pos < 0) return;
    }
    const position = index[pos] ?? text.length;
    const start = Math.max(0, position - 62),
      end = Math.min(text.length, position + 45);
    return { position, anchorText: text.slice(start, end).trim() };
  }
  function attach(platform, turn, blocks, links, refs, text) {
    const state = states.get(turn);
    const search = state?.search,
      results = search?.results || [],
      cards = state?.cards || [];
    if (platform === "Kimi") {
      for (const el of turn.querySelectorAll(".markdown .pua-ref-cite-tag")) {
        if (!shown(el)) continue;
        const label = pseudo(el);
        const site = label.split("|").at(-1)?.trim().toLowerCase();
        if (refs.has(el)) {
          const link = links[refs.get(el)];
          link.citation = true;
          link.kind = "citation";
          link.label ||= label;
        } else if (site) {
          const matches = cards.filter((c) => c.site?.toLowerCase() === site);
          if (matches.length !== 1) continue;
          const { title, url } = matches[0];
          refs.set(el, links.length);
          links.push({ url, title, label, citation: true, kind: "citation" });
        }
      }
      for (const c of cards)
        if (
          !links.some(
            (l) =>
              base(l.url, true) === base(c.url, true) ||
              (!new URL(c.url).hash && base(l.url) === base(c.url)),
          )
        ) {
          links.push({
            title: c.title,
            url: c.url,
            kind: "citation",
            citation: true,
          });
        }
    }
    for (const [el, i] of refs) {
      if (Array.isArray(i)) {
        const point = locationOf(el, blocks, text);
        if (point)
          for (const j of i) {
            const l = links[j];
            (l.occurrences ||= []).push(point);
            if (l.position == null) Object.assign(l, point);
          }
        continue;
      }
      const link = links[i];
      if (
        platform === "DeepSeek" &&
        /^\d+$/.test(el.getAttribute("aria-label") || "")
      ) {
        link.kind = "citation";
        link.citation = true;
        link.label = el.getAttribute("aria-label");
      }
      Object.assign(link, locationOf(el, blocks, text));
    }
    for (const link of links) {
      const key = base(link.url);
      const exact = results.filter(
        (r) => base(r.url, true) === base(link.url, true),
      );
      const same = exact.length
        ? exact
        : results.filter((r) => base(r.url) === key);
      let match =
        same.length === 1
          ? same[0]
          : same.find((x) => String(x.rank) === link.label);
      const candidates = cards.filter((x) => base(x.url) === key);
      const card =
        candidates.find((x) => base(x.url, true) === base(link.url, true)) ||
        (candidates.length === 1 ? candidates[0] : null);
      if (match) link.rank = match.rank;
      const title = card?.title || match?.title;
      if (title) link.title = title;
      if (!link.title && link.label && !/^https?:|^\d+$/.test(link.label))
        link.title = link.label;
      if (link.position == null || platform === "腾讯元宝") {
        const position = text.indexOf(link.url);
        if (position >= 0 && text.lastIndexOf(link.url) === position) {
          const anchorText = text
            .slice(Math.max(0, position - 50), position + link.url.length + 25)
            .trim();
          if (link.position == null)
            Object.assign(link, { position, anchorText });
          else if (link.position !== position)
            (link.occurrences ||= []).push({ position, anchorText });
        }
      }
    }
    return {
      ...(search && { search }),
      ...(state?.refCount > cards.length && {
        missingSources: state.refCount - cards.length,
      }),
    };
  }
  return { sample, attach };
})();
