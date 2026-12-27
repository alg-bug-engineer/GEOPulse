// Read a single rendered row. No synthetic events, requests or page changes.
// Keep this independent of the patrol's paired-row and disclosure machinery.
(() => {
  const deepseek = location.hostname === "chat.deepseek.com";
  const dsAnswer = ".ds-assistant-message-main-content";
  const dsQuestion = ".ds-user-message,.ds-collapsible-text";
  const rowSelector = deepseek
    ? ".ds-message," + dsAnswer + ":not(.ds-message *)"
    : "[data-testid=send_message],[data-testid=receive_message]";
  const body = deepseek
    ? ".ds-markdown,.markdown"
    : "[data-testid=message_text_content],.markdown-body,.markdown";
  const thought =
    (deepseek ? ".ds-think-content,.ds-think-header,.ds-think-block," : "") +
    ".message-node-cot-summary,[data-thinking-box],[data-testid*=think i],[data-testid*=reason i],[class*=thinking i],[class*=think- i],[class*=reasoning i]";
  const cards = "[data-testid*=source_card],[data-testid*=reference_card]";
  const excluded = [
    "nav,aside,form,dialog,[role=menu],[role=toolbar],[role=navigation],[role=dialog],#flow_chat_sidebar",
    "[contenteditable]:not([contenteditable=false]),input,select,textarea,script,style,iframe,svg",
    "[data-testid*=suggest i],[class*=suggest i],[data-testid*=message_action]",
  ].join(",");
  const hidden = "[hidden],[inert],[aria-hidden=true]";
  const targets = "a[href],[data-url],[data-copy-href]";
  // Doubao also sets data-copy-href on ordinary Markdown anchors.
  const badges =
    (deepseek ? ".ds-markdown-cite," : "") +
    "[data-citation],[data-citation-id],[data-citation-ids],:not(a)[data-copy-href],[data-testid*=citation],[class*=citation],[class*=ref_card]";
  const panelSelector =
    "div.flex.flex-col.gap-2.w-full,[data-testid=search_panel],[data-testid=search_block],[data-testid=search_results]";
  const tags = new Set(
    "div span p pre code mark blockquote ol ul li br hr h1 h2 h3 h4 h5 h6 strong b em i s del sup sub table caption thead tbody tfoot tr th td".split(
      " ",
    ),
  );
  const block =
    /^(div|p|pre|blockquote|ol|ul|li|h[1-6]|table|caption|thead|tbody|tfoot|tr)$/;
  const safeId = (s) => (/^[\w.-]{1,128}$/.test(s || "") ? s : "");
  const all = (parent, selector) =>
    Array.from(parent.querySelectorAll(selector));
  function visible(el) {
    if (!el.isConnected || el.closest(hidden)) return false;
    const closed = el.closest("details:not([open])");
    if (closed && !closed.querySelector(":scope > summary")?.contains(el))
      return false;
    if (getComputedStyle(el).display === "contents")
      return [...el.children].some(visible);
    return (
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      [...el.getClientRects()].some(
        (r) => (r.width > 0 && r.height > 0) || el.matches("br,hr"),
      )
    );
  }
  function dsRole(el) {
    if (el.matches(dsAnswer) || el.querySelector(dsAnswer)) return "assistant";
    for (const key of ["messageAuthorRole", "role", "turn", "author"]) {
      const role = el.dataset[key];
      if (role === "assistant" || role === "user") return role;
    }
    if (el.querySelector(dsQuestion)) return "user";
    // Both speakers use the same wrapper. A thinking-only row is already
    // an assistant, even when the answer has not started rendering yet.
    if (
      el.querySelector(
        body +
          "," +
          thought +
          ",.ds-search-query,.ds-search-result,.ds-loading",
      ) ||
      (el.querySelector(".ds-icon") &&
        (dsControls(el).length || dsControls(el, dsBrowse).length))
    )
      return "assistant";
    // An empty incoming placeholder must not replace the immediately
    // preceding user echo as the pending question in the recorder.
    return el.textContent.trim() ? "user" : null;
  }
  function rows() {
    return all(document, rowSelector)
      .filter(
        (el) =>
          !el.parentElement?.closest(rowSelector) &&
          !el.closest(excluded + ",pre,code," + thought) &&
          (!deepseek ||
            (!el.closest(".search-view-card,.ds-search-result") &&
              (!el.querySelector(".search-view-card__title") ||
                el.querySelector(body + "," + dsAnswer)))) &&
          visible(el),
      )
      .map((el) => ({
        el,
        role: deepseek
          ? dsRole(el)
          : el.dataset.testid === "send_message"
            ? "user"
            : "assistant",
        key: safeId(el.dataset.messageId || el.dataset.msgId),
      }))
      .filter((row) => row.role);
  }
  function safeURL(raw) {
    if (!raw || raw.length > 8192 || !/^(https?:\/\/|\/)/i.test(raw)) return "";
    try {
      const url = new URL(raw, location.href);
      if (!/^https?:$/.test(url.protocol)) return "";
      url.username = url.password = "";
      url.hash =
        typeof collectorSafeHash === "function"
          ? collectorSafeHash(url.hash)
          : "";
      for (const key of [...url.searchParams.keys()]) {
        if (
          /key|token|auth|session|sign|cookie|password|secret|^utm_|^(code|did|iid|u_code|flow_extra|device_id|share_app_id|gclid|fbclid)$/i.test(
            key,
          )
        )
          url.searchParams.delete(key);
      }
      return url.href;
    } catch {
      return "";
    }
  }
  function clean(text) {
    return String(text || "").replace(
      /https?:\/\/[^\s<>"'，。；！？）】]+/gi,
      (raw) => {
        const safe = safeURL(raw);
        if (!safe) return "[无效网址]";
        // Preserve the user's exact spelling if nothing sensitive changed.
        return new URL(raw).href === safe ? raw : safe;
      },
    );
  }
  const href = (el) =>
    safeURL(el.dataset.copyHref || el.dataset.url || el.getAttribute("href"));
  // innerText includes aria-hidden and transparent subtrees. Never use it for
  // process notes, search labels or other possibly mixed-content elements.
  function label(el, limit = 500) {
    if (!el || !visible(el)) return "";
    let text = "";
    function visit(n, depth) {
      if (text.length >= limit || depth > 32) return;
      if (n.nodeType === 3) text += n.data;
      else if (n.nodeType === 1 && visible(n) && !n.matches(excluded)) {
        for (const child of n.childNodes) visit(child, depth + 1);
        if (block.test(n.localName) || n.localName === "br") text += " ";
      }
    }
    visit(el, 0);
    return clean(text.replace(/\s+/g, " ").trim()).slice(0, limit);
  }
  const firstLabel = (el, selector) => label(all(el, selector).find(visible));
  const owner = (row, el) =>
    el.closest(rowSelector) === row &&
    !el.closest(excluded + ",pre,code") &&
    visible(el);
  const fromProcess = (row, el) =>
    owner(row, el) && !el.closest(deepseek ? body + "," + dsAnswer : body);
  const sourceId = (el) =>
    safeId(
      el.dataset.sourceId || el.dataset.referenceId || el.dataset.citationId,
    );
  // Removal of another disclosure can change the array index of every
  // remaining panel. Preserve identities across those DOM edits, but never
  // retain references to rows (or any captured data) after they disappear.
  const panelKeys = new WeakMap();
  function panelIds(panels) {
    const used = new Set();
    for (const node of panels.keys()) {
      if (panelKeys.has(node)) used.add(panelKeys.get(node));
    }
    let n = 0;
    for (const node of panels.keys()) {
      n++;
      if (panelKeys.has(node)) continue;
      const named = safeId(node.dataset.stepId);
      let id = named ? "key-" + named : String(n);
      while (used.has(id)) id = String(++n);
      used.add(id);
      panelKeys.set(node, id);
    }
  }
  function result(el) {
    const node = el.matches(targets) ? el : null;
    const candidates = node
      ? [node]
      : all(el, targets).filter(
          (a) => !a.closest(excluded + ",button") && visible(a),
        );
    const url = candidates.length === 1 ? href(candidates[0]) : "";
    const name = label(el);
    const number = name.match(/^(\d{1,4})\s*[.．、]\s*(.+)$/);
    const rank = Number(el.dataset.rank || number?.[1]);
    const title =
      firstLabel(el, "[data-testid*=title],h3,h4") ||
      (number ? number[2] : name);
    return {
      url,
      title,
      displayRank:
        Number.isInteger(rank) && rank > 0 && rank < 10000 ? rank : null,
      snippet: firstLabel(
        el,
        "[data-testid*=snippet],[data-testid*=abstract],.snippet",
      ),
      site: firstLabel(el, "[data-testid*=site],.site"),
      date: firstLabel(el, "time,[data-testid*=date]"),
      sourceId: sourceId(el),
    };
  }
  function panelHeader(panel, row) {
    const heading = all(
      panel,
      ":scope > .cursor-pointer.select-none > .overflow-hidden,:scope > [data-testid*=header],:scope > [data-testid*=summary],:scope > summary,:scope > button",
    ).find((el) => fromProcess(row, el));
    const title = label(heading);
    const counts = title.match(
      /^(?:已?搜索\s*(\d{1,4})\s*个关键词\s*[，,]?\s*)?(?:参考\s*(\d{1,4})\s*篇资料)?$/,
    );
    const named = panel.dataset.testid?.startsWith("search_");
    if (!named && (!title || !counts)) return;
    return { title, counts };
  }
  function readPanel(panel, row, panels) {
    const { title, counts } = panels.get(panel);
    // Doubao repeats the panel's layout classes on the expanded list.
    // Only a confirmed panel can own results or bound a nested search.
    const own = (el) => {
      if (!fromProcess(row, el) || panel.contains(el.closest(thought)))
        return false;
      for (let node = el; node && node !== row; node = node.parentElement)
        if (panels.has(node)) return node === panel;
      return false;
    };
    const queries = [];
    const results = [];
    for (const el of all(
      panel,
      ".mb-8.text-sm.text-dbx-neutral-400,[data-testid=search_queries],[data-testid=search_query]",
    )) {
      if (!own(el)) continue;
      const value = label(el, 5000);
      if (el.dataset.testid === "search_query") {
        if (value) queries.push(value);
      } else if (!el.querySelector("[data-testid=search_query]")) {
        for (const [, word] of value.matchAll(/“([^“”]+)”/gu))
          if (word.trim()) queries.push(word.trim());
      }
    }
    const selector =
      "[data-testid=search_result],[data-testid=search_result_item]," + targets;
    for (const el of all(panel, selector)) {
      if (
        !own(el) ||
        el.closest("button") ||
        panel.contains(el.parentElement.closest(selector))
      )
        continue;
      const item = result(el);
      if (
        (item.url || item.title) &&
        (item.displayRank || el.matches("[data-testid*=search_result]"))
      )
        results.push(item);
    }
    results.sort(
      (a, b) => (a.displayRank ?? Infinity) - (b.displayRank ?? Infinity),
    );
    return {
      kind: "search",
      title: title || "搜索资料",
      text: "",
      queries,
      results,
      expectedQueries: counts?.[1] ? Number(counts[1]) : null,
      expectedResults: counts?.[2] ? Number(counts[2]) : null,
    };
  }
  function references(row, panels) {
    const list = [];
    for (const el of all(row, cards)) {
      if (
        !fromProcess(row, el) ||
        el.closest(thought) ||
        el.querySelector(cards) ||
        panels.some((panel) => panel.contains(el))
      )
        continue;
      const item = result(el);
      if (item.url || item.sourceId)
        list.push({
          ...item,
          card: el.matches("[data-testid*=reference_card]")
            ? "引用卡片"
            : "来源卡片",
        });
    }
    return list;
  }

  // A DeepSeek search list can be mounted outside every message. Accept it
  // only after a trusted click in the owning reply and never reuse a list
  // which was already visible for a different reply.
  const dsCards = "a[href]:has(.search-view-card__title),.ds-search-result";
  const dsQueries =
    ".ds-search-query,[data-testid=search_query],[data-testid=search-query]";
  const dsCount =
    /^(搜索到\s*|已搜索\s*|searched\s+)?(\d{1,4})\s*(?:个网页|个页面|web pages?|results?)$/i;
  const dsBrowse =
    /^(?:浏览了?\s*|browsed\s+)(\d{1,4})\s*(?:个网页|个页面|(?:web )?pages?)$/i;
  function dsControls(row, pattern = dsCount) {
    return all(row, "span,div,button,[role=button]").filter(
      (n) =>
        !n.children.length &&
        pattern.test(n.textContent.trim()) &&
        !n.closest(
          "a,[role=link],:disabled,[aria-disabled=true],.ds-think-content," +
            dsCards +
            "," +
            dsQueries,
        ) &&
        fromProcess(row, n),
    );
  }
  let portal;
  function portalRow() {
    if (!portal) return null;
    const { row, trigger, path, key, until } = portal;
    if (
      path !== location.pathname ||
      !row.contains(trigger) ||
      (row.dataset.messageId || row.dataset.msgId) !== key ||
      !visible(row) ||
      !visible(trigger) ||
      Date.now() > until
    ) {
      portal = null;
      return null;
    }
    return row;
  }
  function externalCards() {
    return all(document, dsCards).filter(
      (n) =>
        !n.parentElement.closest(dsCards) &&
        !n.closest(
          rowSelector + ",nav,form,pre,code,[contenteditable=true],[role=menu]",
        ) &&
        visible(n),
    );
  }
  function onAction(event) {
    if (
      !deepseek ||
      event.type !== "click" ||
      !event.isTrusted ||
      !(event.target instanceof Element)
    )
      return;
    portal = null;
    const el = event.target;
    const row = el.closest(rowSelector);
    if (!row || dsRole(row) !== "assistant" || !visible(row)) return;
    const controls = dsControls(row);
    const trigger = controls.find(
      (n) =>
        n === el ||
        (n.parentElement === el && el !== row) ||
        n.closest("button,[role=button]")?.contains(el),
    );
    if (!trigger || externalCards().length) return;
    portal = {
      row,
      trigger,
      key: row.dataset.messageId || row.dataset.msgId,
      path: location.pathname,
      until: Date.now() + 12000,
    };
  }
  function dsResult(el, expected) {
    const inner = el.matches(targets)
      ? [el]
      : all(el, "a[href]").filter(visible);
    const node = inner.length === 1 && inner[0];
    const url = node && visible(node) && href(node);
    const rank = Number(el.dataset.rank || firstLabel(el, ".ds-markdown-cite"));
    const title = firstLabel(
      el,
      ".search-view-card__title,.ds-search-result-title,[data-testid*=title],h3,h4",
    );
    if (
      !url ||
      !title ||
      !Number.isInteger(rank) ||
      rank < 1 ||
      rank > (expected ?? 9999)
    )
      return null;
    return {
      url,
      title,
      displayRank: rank,
      snippet: firstLabel(
        el,
        ".search-view-card__snippet,.ds-search-result-snippet,.snippet",
      ),
      site: firstLabel(el, ".search-view-card__site,.site"),
      date: firstLabel(el, "time,[data-testid*=date]"),
      sourceId: sourceId(el),
    };
  }
  function dsSearch(row, controls, skip) {
    const counts = controls.map((node) => label(node).match(dsCount));
    // The per-search counts can overlap. Only the final list declares the
    // aggregate number of sources, so never sum the individual step labels.
    const total =
      counts.find((m) => !m[1]) || (counts.length === 1 ? counts[0] : null);
    const expected = total ? Number(total[2]) : null;
    const words = all(row, dsQueries).filter(
      (n) => fromProcess(row, n) && !n.closest(thought),
    );
    const cards = all(row, dsCards).filter(
      (n) =>
        fromProcess(row, n) &&
        !n.parentElement.closest(dsCards) &&
        !n.closest(thought),
    );
    for (const node of [...controls, ...words, ...cards]) skip.add(node);
    if (portalRow() === row) {
      const selected = counts[controls.indexOf(portal.trigger)];
      if (
        selected &&
        total &&
        (selected === total ||
          (counts.length === 2 && selected[2] === total[2]))
      )
        cards.push(...externalCards());
    }
    if (!controls.length && !words.length && !cards.length) return;
    const results = cards.map((el) => dsResult(el, expected)).filter(Boolean);
    results.sort((a, b) => a.displayRank - b.displayRank);
    return {
      kind: "search",
      title: total?.[0] || "搜索结果",
      text: counts
        .filter((m) => m !== total)
        .map((m) => m[0])
        .join("\n"),
      queries: words.map((el) => label(el)).filter(Boolean),
      results,
      expectedQueries: null,
      expectedResults: expected,
    };
  }
  function dsProcess(row, allow, skip, gaps, add) {
    const parts = new Map();
    const controls = dsControls(row);
    const search = dsSearch(row, controls, skip);
    if (search) parts.set(controls[0] || [...skip][0], [search, "deepseek"]);

    // "浏览 N 个页面" is an unranked list. Only read its own links, never
    // neighbouring reasoning or the answer. It is not a citation index.
    const browsing = new Set(
      dsControls(row, dsBrowse).filter((n) =>
        n.parentElement.previousElementSibling?.matches(".ds-icon"),
      ),
    );
    panelIds(browsing);
    for (const node of browsing) {
      const title = label(node);
      const expectedResults = Number(title.match(dsBrowse)[1]);
      const results = [];
      for (const a of all(node.parentElement, "a[href]")) {
        if (!fromProcess(row, a) || a.closest(".ds-think-content," + dsCards))
          continue;
        const url = href(a),
          name = label(a);
        if (url && name)
          results.push({ url, title: name, observedOrder: results.length + 1 });
      }
      parts.set(node, [
        {
          kind: "search",
          title,
          text: "",
          queries: [],
          results,
          expectedQueries: null,
          expectedResults,
        },
        "browse-" + panelKeys.get(node),
      ]);
    }

    if (allow) {
      // One reasoning panel can contain several Markdown blocks separated
      // by tool invocations. Keep their identities when a block collapses
      // and retain the visible order instead of flattening the wrapper.
      const pieces = new Set(
        all(row, ".ds-think-content").filter(
          (node) => !node.parentElement.closest(".ds-think-content"),
        ),
      );
      panelIds(pieces);
      const heading = firstLabel(row, ".ds-think-header,.ds-thinking-header");
      let count = 0;
      for (const node of pieces) {
        if (!owner(row, node) || node.closest(dsAnswer)) continue;
        const info = content([node], skip, gaps, true);
        if (!info.text.trim()) continue;
        const key = panelKeys.get(node);
        const title = (key === "1" && heading) || "思考步骤 " + key;
        parts.set(node, [
          { kind: "thought", title, ...info },
          "deepseek-detail-" + key,
        ]);
        count++;
      }
      if (!count && heading) gaps.add("思考详情未展开，仅记录可见状态");
    }
    for (const node of [...parts.keys()].sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    )) {
      const [value, key] = parts.get(node);
      add(value, node, key);
    }
  }
  function sourceIds(el) {
    const raw =
      el.dataset.citationIds ||
      el.dataset.citationId ||
      el.dataset.citation ||
      el.dataset.sourceId ||
      el.dataset.referenceId ||
      "";
    return raw
      .split(/[,，\s]+/)
      .map(safeId)
      .filter(Boolean)
      .slice(0, 30);
  }
  function linkFor(el, citation) {
    const inner = all(el, targets).filter(
      (n) => visible(n) && !n.closest(excluded),
    );
    const addresses = el.matches(targets) ? [el] : inner;
    const urls = [...new Set(addresses.map(href).filter(Boolean))];
    // Only a unique, explicitly related, visible tooltip can supply a URL
    // on hover. Never sample other open drawers elsewhere on the page.
    let hover;
    if (citation && !urls.length) {
      const id = el.getAttribute("aria-describedby");
      if (id && !/\s/.test(id) && id.length <= 160) {
        const target = document.getElementById(id);
        if (
          target?.matches("[role=tooltip]") &&
          visible(target) &&
          !target.closest(excluded + "," + thought + "," + body) &&
          (!target.closest(rowSelector) ||
            target.closest(rowSelector) === el.closest(rowSelector)) &&
          all(document, "[aria-describedby]").filter(
            (n) => n.getAttribute("aria-describedby") === id,
          ).length === 1
        ) {
          hover = result(target);
          if (hover.url) urls.push(hover.url);
        }
      }
    }
    return {
      kind: citation ? "citation" : "link",
      label: label(el) || clean(el.getAttribute("aria-label")).slice(0, 250),
      title: clean(el.dataset.copyLabel || el.title || hover?.title).slice(
        0,
        500,
      ),
      url: urls[0] || "",
      ...(urls.length > 1 && {
        targets: urls.map((url) => ({ url, title: "" })),
      }),
      ...(citation && { sourceIds: sourceIds(el) }),
    };
  }

  // Traverse a visible subtree once, recording occurrence offsets against
  // exactly the sanitized string we return. Never search repeated phrases.
  function content(roots, skip, gaps, process = false) {
    const links = [];
    let text = "",
      pendingBreak = "",
      count = 0;
    const newline = () => {
      if (text && !text.endsWith("\n")) pendingBreak = "\n";
    };
    function append(value) {
      if (!value) return;
      text += pendingBreak + value;
      pendingBreak = "";
    }
    function walk(node, path, inLink, literal) {
      if (++count > 30000 || path.length > 52 || text.length > 500000) {
        gaps.add("页面结构或正文过长，内容已截断");
        return null;
      }
      if (node.nodeType === 3) {
        const value = clean(node.data);
        if (!literal && !value.trim() && /[\r\n]/.test(value)) return null;
        append(value);
        return value;
      }
      if (
        node.nodeType !== 1 ||
        skip.has(node) ||
        !visible(node) ||
        node.matches(excluded)
      )
        return null;
      const name = node.localName;
      if ((!process && node.matches(thought)) || node.matches(cards))
        return null;
      if (
        deepseek &&
        node.matches(
          ".ds-icon-button,.ds-message-actions,.ds-action-bar,[role=button]:not(.ds-markdown-cite)",
        )
      )
        return null;
      const badge =
        node.matches(badges) ||
        (deepseek &&
          name === "a" &&
          (/^\d{1,4}$/.test(node.getAttribute("aria-label")) ||
            node.querySelector(".ds-markdown-cite"))) ||
        (name === "sup" && !!node.querySelector(targets + "," + badges));
      const hasLink = !literal && !inLink && (badge || node.matches(targets));
      if (name === "button" && !hasLink && !process) return null;
      if (name === "br") {
        pendingBreak = "";
        append("\n");
        return { tag: "br", children: [] };
      }
      if (name === "hr") {
        newline();
        return { tag: "hr", children: [] };
      }
      if (node.matches("img,video,audio,canvas,[data-testid=attachment]")) {
        const kind =
          { img: "图片", video: "视频", audio: "音频", canvas: "图形" }[name] ||
          "附件";
        const note = clean(node.alt || node.getAttribute("aria-label")).slice(
          0,
          200,
        );
        const value = "[" + kind + (note ? " · " + note : "") + "]";
        append(value);
        return value;
      }
      if (block.test(name)) newline();
      if (
        node.matches("th,td") &&
        node.previousElementSibling?.matches("th,td")
      )
        pendingBreak = "\t";
      const tree = { tag: tags.has(name) ? name : "span", children: [] };
      if (name === "code") {
        const lang = safeId(
          node.dataset.language ||
            node.className.match(/(?:^|\s)language-([\w.+-]+)/)?.[1],
        );
        if (lang) tree.lang = lang;
      }
      if (hasLink) {
        const link = linkFor(node, badge);
        link.position = text.length + pendingBreak.length;
        link.blockId = "block-" + path[0];
        link.path = path;
        link.match = link.url ? "direct" : "unmatched";
        tree.ref = links.push(link) - 1;
      }
      for (const child of node.childNodes) {
        const value = walk(
          child,
          [...path, tree.children.length],
          inLink || hasLink,
          literal || name === "code" || name === "pre",
        );
        if (value) tree.children.push(value);
      }
      if (hasLink && !tree.children.length) {
        const fallback = links[tree.ref].label || "〔链接〕";
        append(fallback);
        tree.children.push(fallback);
      }
      if (block.test(name)) newline();
      return tree.children.length ? tree : null;
    }
    const tree = { tag: "div", children: [] };
    for (const root of roots) {
      newline();
      const value = walk(root, [tree.children.length], false, false);
      if (value) tree.children.push(value);
    }
    for (const link of links) {
      const i = link.position;
      link.anchorText = text.slice(Math.max(0, i - 28), i + 44);
    }
    return { text, tree, links };
  }

  function bind(links, steps) {
    const groups = steps.filter(
      (s) =>
        s.kind === "search" &&
        s.provenance === "原页" &&
        !s.id?.startsWith("search-browse-"),
    );
    const collection = groups.flatMap((g) => g.results);
    const stream = deepseek
      ? steps
          .filter((s) => s.kind === "search" && s.provenance === "同源流")
          .flatMap((s) => s.results)
      : [];
    return links.map((link) => {
      if (link.kind !== "citation") return link;
      if (link.url && link.match === "direct") {
        const choices = collection.filter((r) => r.url === link.url);
        if (!choices.length && deepseek)
          choices.push(...stream.filter((r) => r.url === link.url));
        return !link.title && choices.length === 1
          ? { ...link, title: choices[0].title }
          : link;
      }
      // A number alone is never a citation. Only an explicit citation widget
      // in a single group can use its original display number as a fallback.
      const matches = [];
      if (link.sourceIds?.length) {
        for (const id of link.sourceIds) {
          const byId = collection.filter((r) => r.sourceId === id && r.url);
          if (byId.length !== 1) {
            matches.length = 0;
            break;
          }
          matches.push(byId[0]);
        }
      } else if (
        (groups.length === 1 || (deepseek && !groups.length)) &&
        /^\[?\d{1,4}\]?$/.test(link.label)
      ) {
        const rank = Number(link.label.replace(/\D/g, ""));
        const byRank = collection.filter(
          (r) => r.displayRank === rank && r.url,
        );
        if (byRank.length === 1) matches.push(byRank[0]);
        else if (
          !byRank.length &&
          deepseek &&
          rank > 0 &&
          rank <= (groups[0]?.expectedResults ?? 9999)
        ) {
          // Stream order is not a rank. Two conflicting explicit ranks
          // leave the marker unbound until its real drawer is displayed.
          const explicit = stream.filter(
            (r) => r.explicitStreamRank === rank && r.url,
          );
          if (new Set(explicit.map((r) => r.url)).size === 1)
            matches.push(explicit[0]);
        }
      }
      const updated = { ...link };
      delete updated.targets;
      if (!matches.length) return { ...updated, url: "", match: "unmatched" };
      if (matches.length > 1)
        updated.targets = matches.map(({ url, title }) => ({ url, title }));
      return {
        ...updated,
        url: matches[0].url,
        title: matches[0].title,
        match: "unique",
      };
    });
  }
  function status(row) {
    if (row.role === "user") return "complete";
    const shown = (selector) =>
      all(row.el, selector).some(
        (el) =>
          visible(el) &&
          !el.closest(
            body + "," + thought + ",pre,code,[data-testid*=suggest]",
          ),
      );
    if (
      row.el.dataset.status === "stopped" ||
      shown("[data-testid=message_stopped],[data-testid=stop_response]")
    )
      return "stopped";
    if (
      row.el.dataset.status === "failed" ||
      shown("[data-testid=message_error],[data-testid=message_failed]")
    )
      return "failed";
    if (
      row.el.dataset.status === "complete" ||
      (deepseek &&
        row.el.querySelector(dsAnswer) &&
        row.el.nextElementSibling?.matches(".ds-flex") &&
        all(
          row.el.nextElementSibling,
          ":scope > .ds-flex > [role=button].ds-button--iconLabelTertiary",
        ).some(
          (button) =>
            visible(button) &&
            /^(朗读|Read aloud|本轮消耗额度)$/i.test(
              button.getAttribute("aria-label"),
            ),
        )) ||
      (deepseek &&
        shown(
          ".ds-message-actions,.ds-action-bar,[aria-label=复制],[aria-label=重新生成],[aria-label=Copy i],[aria-label=Regenerate i]",
        )) ||
      shown("[data-testid=message_action_copy]")
    )
      return "complete";
    return "generating";
  }

  function finalize(message) {
    const links = bind(message.links, message.steps);
    const notes = new Set(
      message.gaps.filter((reason) => !/^\d+ 处引文来源未匹配$/.test(reason)),
    );
    const unbound = links.filter((l) => l.kind === "citation" && !l.url).length;
    if (unbound) notes.add(unbound + " 处引文来源未匹配");
    let index = 0;
    for (const step of message.steps) {
      if (step.kind !== "search" || step.provenance !== "原页") continue;
      const prefix = "第 " + ++index + " 组";
      if (
        step.expectedQueries != null &&
        step.queries.length !== step.expectedQueries
      )
        notes.add(
          prefix + "检索词 " + step.queries.length + "/" + step.expectedQueries,
        );
      if (step.expectedResults != null) {
        const distinct = new Set(
          step.id?.startsWith("search-browse-")
            ? step.results.map((r) => r.url)
            : step.results
                .map((r) => r.displayRank)
                .filter((i) => i > 0 && i <= step.expectedResults),
        );
        if (
          distinct.size !== step.expectedResults ||
          step.results.length !== distinct.size
        )
          notes.add(
            prefix +
              "资料 " +
              distinct.size +
              "/" +
              step.expectedResults +
              "，请展开核对",
          );
      }
      if (step.results.some((r) => !r.url))
        notes.add(prefix + "有资料缺少可用链接");
    }
    return { ...message, links, gaps: [...notes] };
  }
  function read(row, { thought: allow = false } = {}) {
    const { el, role } = row;
    const gaps = new Set(),
      skip = new Set(),
      steps = [];
    const add = (value, node, suffix) => {
      const index = steps.filter((s) => s.kind === value.kind).length + 1;
      const id =
        value.kind + "-" + (suffix || safeId(node?.dataset.stepId) || index);
      steps.push({
        ...value,
        id,
        provenance: "原页",
        observedAt: Date.now(),
        order: steps.length + 1,
      });
    };
    if (role === "assistant") {
      const panels = new Map();
      if (deepseek) dsProcess(el, allow, skip, gaps, add);
      for (const panel of deepseek ? [] : all(el, panelSelector)) {
        if (!fromProcess(el, panel)) continue;
        const value = panelHeader(panel, el);
        if (value) {
          skip.add(panel);
          panels.set(panel, value);
        }
      }
      panelIds(panels);
      let box = 0;
      for (const node of deepseek
        ? []
        : all(el, panelSelector + "," + thought)) {
        if (panels.has(node)) {
          add(readPanel(node, el, panels), node, panelKeys.get(node));
          continue;
        }
        if (
          !node.matches(thought) ||
          node.parentElement.closest(thought) ||
          !fromProcess(el, node) ||
          [...panels.keys()].some((p) => p.contains(node))
        )
          continue;
        skip.add(node);
        if (!allow) continue;
        // Expert mode replaces the expanded step list with only its title
        // when generation completes. Read visible parts independently so a
        // collapsed title can never replace the earlier process text.
        const parts = all(
          node,
          "[data-thinking-box=title],[data-thinking-box=step-message]",
        ).filter(
          (part) =>
            owner(el, part) &&
            ![...panels.keys()].some((p) => p.contains(part)),
        );
        if (parts.length) {
          box++;
          let n = 0;
          for (const part of parts) {
            const info = content([part], skip, gaps, true);
            if (!info.text.trim()) continue;
            const header = part.dataset.thinkingBox === "title";
            const title = header ? info.text : "思考步骤 " + ++n;
            const key = header
              ? /完成|结束|已思考/.test(title)
                ? "end"
                : "start"
              : "detail-" + (safeId(part.dataset.stepId) || n);
            add(
              { kind: "thought", title, ...info },
              part,
              "box-" + box + "-" + key,
            );
          }
          if (!n && node.querySelector("[data-testid=expand-result-btn]"))
            gaps.add("思考详情未展开，仅记录可见状态");
          continue;
        }
        const info = content([node], skipWithRoot(skip, node), gaps, true);
        if (!info.text.trim()) continue;
        const title =
          firstLabel(
            node,
            "summary,[data-testid*=header],[data-testid*=title],button[aria-expanded]",
          ) ||
          (/^已?思考.{0,15}$/.test(info.text)
            ? info.text
            : /summary/.test(node.dataset.testid)
              ? "思考摘要"
              : "思考过程");
        add({ kind: "thought", title, ...info }, node);
      }
      const results = references(el, [...panels.keys()]);
      if (results.length)
        add(
          {
            kind: "search",
            title: "来源与引用卡片",
            text: "",
            queries: [],
            results,
            expectedQueries: null,
            expectedResults: null,
          },
          null,
          "cards",
        );
      if (!allow) gaps.add("思考记录未开启");
      else if (!steps.some((s) => s.kind === "thought"))
        gaps.add("未观察到页面展示的思考");
    }
    function blocks(selector) {
      return all(el, selector).filter(
        (n) =>
          owner(el, n) &&
          !n.closest(cards + "," + thought) &&
          !n.parentElement.closest(selector) &&
          ![...skip].some((p) => p.contains(n)),
      );
    }
    // The process and the final answer may both contain Markdown. Prefer
    // the speaker-specific root and only fall back on older markup.
    let nodes = deepseek
      ? el.matches(dsAnswer)
        ? [el]
        : blocks(role === "assistant" ? dsAnswer : dsQuestion)
      : [];
    if (!nodes.length) nodes = blocks(body);
    if (!nodes.length && !deepseek) nodes = blocks("[class*=message-content]");
    // A DeepSeek reasoning-only assistant has no answer yet. Do not use the
    // whole message as its body or controls and process notes could leak in.
    if (!nodes.length && (!deepseek || role === "user")) nodes = [el];
    const bodyData = content(nodes, skip, gaps);
    const state = status(row);
    if (!bodyData.text.trim() && state !== "generating")
      gaps.add("未识别可见正文");
    return finalize({
      role,
      ...bodyData,
      steps,
      gaps: [...gaps],
      status: state,
    });
  }
  function skipWithRoot(skip, root) {
    const others = new Set(skip);
    others.delete(root);
    return others;
  }

  function searchMerge(prev, now) {
    const queries =
      now.queries.length >= prev.queries.length ? now.queries : prev.queries;
    const results = [...now.results];
    for (const item of prev.results) {
      const current = results.find(
        (r) =>
          r.displayRank === item.displayRank &&
          (r.url === item.url || (r.sourceId && r.sourceId === item.sourceId)),
      );
      if (current) {
        const i = results.indexOf(current);
        results[i] = { ...current };
        for (const field of [
          "url",
          "snippet",
          "site",
          "date",
          "sourceId",
          "title",
        ])
          if (!current[field] && item[field]) results[i][field] = item[field];
      } else results.push(item);
    }
    results.sort(
      (a, b) => (a.displayRank ?? Infinity) - (b.displayRank ?? Infinity),
    );
    const changed =
      queries.length > prev.queries.length ||
      results.length > prev.results.length;
    return {
      ...prev,
      ...now,
      // Collapsing DeepSeek's process leaves only the aggregate footer.
      ...(deepseek && !now.text && prev.text && { text: prev.text }),
      results,
      queries,
      expectedQueries: now.expectedQueries ?? prev.expectedQueries,
      expectedResults: now.expectedResults ?? prev.expectedResults,
      ...(changed && { supplementedAt: now.observedAt }),
    };
  }
  function compatible(a, b) {
    if (a.kind !== "search") return true;
    // A remounted group can reuse a position, or the page can replace a
    // search step with another. Never move conflicting ranked results into
    // the earlier group merely because their positions coincide.
    if (
      a.queries.length &&
      b.queries.length &&
      !a.queries.some((q) => b.queries.includes(q))
    )
      return false;
    const occupied = new Map();
    for (const r of a.results) {
      if (!r.displayRank || !r.url) continue;
      if (!occupied.has(r.displayRank)) occupied.set(r.displayRank, new Set());
      occupied.get(r.displayRank).add(r.url);
    }
    for (const t of b.results) {
      const sameRank = occupied.get(t.displayRank);
      if (sameRank && t.url && !sameRank.has(t.url)) return false;
    }
    return true;
  }
  function merge(old, current) {
    if (!old || old.role !== current.role) return current;
    const steps = [...old.steps];
    for (const step of current.steps) {
      let id = step.id;
      let at = steps.findIndex((s) => s.id === id && s.provenance === "原页");
      let attempt = 1;
      while (at >= 0 && !compatible(steps[at], step)) {
        id = step.id + "." + ++attempt;
        at = steps.findIndex((s) => s.id === id && s.provenance === "原页");
      }
      if (at < 0) {
        steps.push({ ...step, id, order: steps.length + 1 });
        continue;
      }
      const previous = steps[at];
      const update =
        step.kind === "search"
          ? searchMerge(previous, step)
          : step.text === step.title && previous.text !== previous.title
            ? previous
            : step;
      steps[at] = {
        ...update,
        id,
        observedAt: previous.observedAt,
        order: previous.order,
      };
    }
    const message = { ...old, ...current, steps };
    if (!current.text && old.text) {
      message.text = old.text;
      message.tree = old.tree;
      message.links = old.links;
    } else if (old.text === current.text) {
      // A tooltip may have disappeared by the next checkpoint. Preserve it
      // only for the same version, text, occurrence and unchanged marker.
      message.links = message.links.map((l, i) => {
        const before = old.links[i];
        if (
          !l.url &&
          l.kind === "citation" &&
          before?.kind === l.kind &&
          before.match === "direct" &&
          before.position === l.position &&
          before.label === l.label &&
          JSON.stringify(before.sourceIds) === JSON.stringify(l.sourceIds) &&
          JSON.stringify(before.path) === JSON.stringify(l.path)
        )
          return before;
        return l;
      });
    }
    message.gaps = [...old.gaps, ...current.gaps].filter(
      (reason) =>
        !/^第 \d+ 组|^\d+ 处引文/.test(reason) &&
        !(
          steps.some((s) => s.kind === "thought") &&
          reason === "未观察到页面展示的思考"
        ) &&
        !(
          steps.some(
            (s) => s.kind === "thought" && s.id.includes("-detail-"),
          ) && reason === "思考详情未展开，仅记录可见状态"
        ) &&
        !(message.text && reason === "未识别可见正文"),
    );
    return finalize(message);
  }
  window.organicEvidence = Object.freeze({
    rows,
    read,
    merge,
    finalize,
    rowSelector,
    onAction,
    portalRow,
  });
})();
