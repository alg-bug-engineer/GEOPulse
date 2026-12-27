// Read a single rendered row. No synthetic events, requests or page changes.
// Keep this independent of the patrol's paired-row and disclosure machinery.
(() => {
  const deepseek = location.hostname === "chat.deepseek.com";
  const chatgpt = location.hostname === "chatgpt.com";
  const gemini = location.hostname === "gemini.google.com";
  // Keep the turn wrapper as the owner of its actions as well as its text.
  // A nested author element must never become a second row or intercept
  // MutationObserver's closest(rowSelector) lookup.
  const web = chatgpt
    ? {
        rows: "[data-user-message-bubble],[data-turn-response],:is([data-turn=user],[data-turn=assistant],:is([data-message-author-role=user],[data-message-author-role=assistant]):not(:is([data-turn=user],[data-turn=assistant]) *)):not([data-talvt-turn-state],[data-talvt-turn-state] *,:has([data-user-message-bubble],[data-turn-response]))",
        question:
          "[data-search-result-target] [dir=auto],[data-search-result-target][dir=auto],.user-message-bubble-color,[data-message-author-role=user] .whitespace-pre-wrap",
        answer:
          "[data-response-body],[data-markdown-text-style=assistant-message],.markdown",
        complete:
          "[data-testid=copy-turn-action-button],[data-testid=good-response-turn-action-button],[data-testid=bad-response-turn-action-button]",
      }
    : gemini
      ? {
          rows: "user-query,model-response,user-query-content:not(user-query *),response-container:not(model-response *)",
          question: ".query-text,[data-test-id=user-query-text]",
          answer: "message-content,.markdown-main-panel,.model-response-text",
          complete:
            "message-actions button,[data-test-id=copy-button],[data-test-id=copy-response-button]",
        }
      : null;
  const dsAnswer = ".ds-assistant-message-main-content";
  const dsQuestion = ".ds-user-message,.ds-collapsible-text";
  const rowSelector =
    web?.rows ||
    (deepseek
      ? ".ds-message," + dsAnswer + ":not(.ds-message *)"
      : "[data-testid=send_message],[data-testid=receive_message]");
  const body =
    web?.answer ||
    (deepseek
      ? ".ds-markdown,.markdown"
      : "[data-testid=message_text_content],.markdown-body,.markdown");
  const thought =
    (deepseek ? ".ds-think-content,.ds-think-header,.ds-think-block," : "") +
    (web
      ? "model-thoughts,thinking-overlay,thoughts-container,.thoughts-container,.thoughts-content,[data-test-id*=thought i],[data-test-id*=think i],[data-testid*=thought i],[data-transcript-key^=chatgpt-reasoning-group],"
      : "") +
    ".message-node-cot-summary,[data-thinking-box],[data-testid*=think i],[data-testid*=reason i],[class*=thinking i],[class*=think- i],[class*=reasoning i]";
  const cards = "[data-testid*=source_card],[data-testid*=reference_card]";
  const excluded = [
    "nav,aside,form,dialog,[role=menu],[role=toolbar],[role=navigation],[role=dialog],#flow_chat_sidebar",
    "[contenteditable]:not([contenteditable=false]),input,select,textarea,script,style,iframe,svg",
    "[data-testid*=suggest i],[class*=suggest i],[data-testid*=message_action]",
    ...(web
      ? [
          "mat-icon,.material-symbols-outlined,.sr-only,.visually-hidden,.cdk-visually-hidden,h4[data-conversation-role]",
          "message-actions,elicitations,.elicitations-container,.code-block-decoration,.code-block-header,[data-test-id*=suggest],[data-testid*=follow-up],follow-up-chips,[data-turn-disclosure-button],[data-history-section][data-open=false]",
        ]
      : []),
  ].join(",");
  const hidden = "[hidden],[inert],[aria-hidden=true]";
  const missingThought = "思考详情未展开或原页未提供可见内容";
  const targets = "a[href],[data-url],[data-copy-href]";
  // Doubao also sets data-copy-href on ordinary Markdown anchors.
  const badges =
    (deepseek ? ".ds-markdown-cite," : "") +
    (web
      ? "[data-test-id*=citation],inline-citation,source-footnote:has(a[href]):not(:has(source-inline-chip)),source-inline-chip,sources-inline-chip,.sources-inline-chip,.source-pill,"
      : "") +
    "[data-citation],[data-citation-id],[data-citation-ids],:not(a)[data-copy-href],[data-testid*=citation],[class*=citation],[class*=ref_card]";
  const panelSelector =
    "div.flex.flex-col.gap-2.w-full,[data-testid=search_panel],[data-testid=search_block],[data-testid=search_results]";
  const thoughtStep = "[data-thinking-box=step-message]";
  const thoughtTool = "[data-thinking-box=step-tool-call]";
  const searchHeading =
    /^(?:已?搜索\s*(\d{1,4})\s*个关键词\s*[，,]?\s*)?(?:参考\s*(\d{1,4})\s*篇资料)?$/;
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
    if (!el.isConnected) return false;
    const barrier = el.closest(hidden);
    // Gemini duplicates the question for screen readers in a hidden h5.
    // Only the rendered query lines beside that heading use aria-hidden
    // to prevent double speech. Keep every other visibility check intact.
    if (
      barrier &&
      !(
        gemini &&
        barrier.matches(
          "user-query .query-text:has(> h5.cdk-visually-hidden.screen-reader-user-query-label) > p.query-text-line[dir=auto][aria-hidden=true]:not([hidden],[inert])",
        ) &&
        barrier.closest(rowSelector)?.localName === "user-query" &&
        !barrier.parentElement.closest(hidden)
      )
    )
      return false;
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
      .map((el) => {
        const data = el.dataset;
        let role = data.testid === "send_message" ? "user" : "assistant";
        if (deepseek) role = dsRole(el);
        if (gemini)
          role = el.matches("user-query,user-query-content")
            ? "user"
            : "assistant";
        if (chatgpt)
          role = el.matches(
            "[data-user-message-bubble],[data-turn=user],[data-message-author-role=user]",
          )
            ? "user"
            : "assistant";
        const key =
          data.messageId ||
          data.msgId ||
          (chatgpt &&
            (data.turnId ||
              el.closest("[data-turn-key]")?.dataset.turnKey ||
              all(
                el,
                "[data-message-author-role=" + role + "][data-message-id]",
              ).find(visible)?.dataset.messageId)) ||
          (gemini && data.responseId);
        return { el, role, key: safeId(key || "") };
      })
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
        if (collectorPrivateParam(key)) url.searchParams.delete(key);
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
        if (
          web &&
          n !== el &&
          el.localName !== "thinking-overlay" &&
          n.matches(thought)
        )
          return;
        for (const child of n.childNodes) visit(child, depth + 1);
        if (block.test(n.localName) || n.localName === "br") text += " ";
      }
    }
    visit(el, 0);
    return clean(text.replace(/\s+/g, " ").trim()).slice(0, limit);
  }
  const firstLabel = (el, selector, limit) =>
    label(all(el, selector).find(visible), limit);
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
  function result(el, allowed) {
    const node = el.matches(targets) ? el : null;
    const candidates = node
      ? [node]
      : all(el, targets).filter((a) =>
          allowed ? allowed(a) : !a.closest(excluded + ",button") && visible(a),
        );
    const url = candidates.length === 1 ? href(candidates[0]) : "";
    const name = label(el);
    const number = name.match(/^(\d{1,4})\s*[.．、]\s*(.+)$/);
    const rank = Number(el.dataset.rank || number?.[1]);
    const title =
      firstLabel(
        el,
        "[data-testid*=title],h3,h4,:scope > span.whitespace-nowrap + div.flex-1.truncate",
      ) || (number ? number[2] : name);
    return {
      url,
      title,
      displayRank:
        Number.isInteger(rank) && rank > 0 && rank < 10000 ? rank : null,
      snippet: firstLabel(
        el,
        "[data-testid*=snippet],[data-testid*=abstract],.snippet",
        2000,
      ),
      site: firstLabel(el, "[data-testid*=site],.site"),
      date: firstLabel(el, "time,[data-testid*=date]"),
      sourceId: sourceId(el),
    };
  }
  // When a card becomes a link or moves between two rendered copies, the
  // visible list can briefly contain both. Keep conflicting URLs separate:
  // their rank alone cannot establish the correct target of a citation.
  function rankedResults(items, expected) {
    const results = [];
    for (const item of items) {
      if (!item || (expected != null && item.displayRank > expected)) continue;
      const before =
        item.displayRank &&
        results.find(
          (r) =>
            r.displayRank === item.displayRank &&
            (!(r.sourceId && item.sourceId) || r.sourceId === item.sourceId) &&
            (r.url && item.url
              ? r.url === item.url
              : (r.sourceId && r.sourceId === item.sourceId) ||
                (r.title && r.title === item.title)),
        );
      if (!before) results.push({ ...item });
      else
        for (const field of [
          "url",
          "title",
          "snippet",
          "site",
          "date",
          "sourceId",
        ])
          if (!before[field] && item[field]) before[field] = item[field];
    }
    return results.sort(
      (a, b) => (a.displayRank ?? Infinity) - (b.displayRank ?? Infinity),
    );
  }
  function panelHeader(panel, row) {
    const heading = all(
      panel,
      ":scope > .cursor-pointer.select-none > .overflow-hidden,:scope > [data-copy-ignore].cursor-pointer > .text-dbx-text-secondary,:scope > [data-testid*=header],:scope > [data-testid*=summary],:scope > summary,:scope > button",
    ).find((el) => fromProcess(row, el));
    const title = label(heading);
    const counts = title.match(searchHeading);
    const named = panel.dataset.testid?.startsWith("search_");
    if (!named && (!title || !counts)) return;
    const trigger = heading?.matches(
      ".cursor-pointer.select-none > .overflow-hidden,[data-copy-ignore].cursor-pointer > .text-dbx-text-secondary",
    )
      ? heading.parentElement
      : heading;
    return { title, counts, trigger };
  }
  function doubaoPanels(row) {
    const panels = new Map();
    for (const panel of all(row, panelSelector)) {
      // Expert tool calls can reuse this layout. They require thought
      // permission, unlike ordinary Doubao search panels between steps.
      if (
        panel.closest(thoughtTool) ||
        panel.matches(
          thoughtStep + ':has(> div[class~="group/thinking-title"])',
        ) ||
        !fromProcess(row, panel)
      )
        continue;
      const value = panelHeader(panel, row);
      if (value) panels.set(panel, value);
    }
    panelIds(panels);
    return panels;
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
    return searchStep(title, counts, queries, results);
  }
  function searchStep(title, counts, queries, results) {
    const expectedResults = counts?.[2] ? Number(counts[2]) : null;
    return {
      kind: "search",
      title: title || "搜索资料",
      text: "",
      queries,
      results: rankedResults(results, expectedResults),
      expectedQueries: counts?.[1] ? Number(counts[1]) : null,
      expectedResults,
    };
  }

  // In expert mode the heading belongs to a single thought step. Its
  // sibling list is mounted only while open, sometimes well after the click.
  function thoughtSearchPanels(row) {
    const panels = new Map();
    const keys = new Set();
    for (const root of all(
      row,
      '.message-node-cot-summary [class*="thinking-box-root"] [data-thinking-box=content] ' +
        thoughtStep +
        "[data-message-id]",
    )) {
      if (
        !fromProcess(row, root) ||
        root.parentElement.closest(thoughtStep + "," + thoughtTool)
      )
        continue;
      const triggers = all(
        root,
        ':scope > div[class~="group/thinking-title"].cursor-pointer.select-none:has(svg[data-thinking-icon-image])',
      ).filter(visible);
      const [trigger] = triggers;
      if (
        triggers.length !== 1 ||
        !safeDisclosure(row, trigger) ||
        trigger.closest("button,[form]") ||
        trigger.querySelector("button,[role=button],[form]")
      )
        continue;
      const title = label(trigger);
      const counts = title.match(searchHeading);
      if (!counts || (!Number(counts[1]) && !Number(counts[2]))) continue;
      const tools = all(root, thoughtTool).filter(
        (tool) =>
          tool.closest(thoughtStep) === root &&
          !tool.parentElement.closest(thoughtTool) &&
          !trigger.contains(tool) &&
          fromProcess(row, tool),
      );
      const queries = [],
        results = [];
      for (const tool of tools) {
        const own = (el) =>
          el.closest(thoughtTool) === tool &&
          el.closest(thoughtStep) === root &&
          !el.closest("button") &&
          fromProcess(row, el);
        for (const el of all(tool, ".text-dbx-neutral-400")) {
          if (!own(el) || el.closest("a")) continue;
          for (const [, word] of label(el, 5000).matchAll(/“([^“”]+)”/gu))
            if (word.trim()) queries.push(word.trim());
        }
        for (const el of all(
          tool,
          "a[data-thinking-box-tool-call=true][data-tool-call-item-id][href]",
        )) {
          if (!own(el)) continue;
          const rank = firstLabel(el, ":scope > span").match(
            /^(\d{1,4})\s*[.．、]$/,
          );
          if (!Number(rank?.[1])) continue;
          results.push({
            ...result(el),
            displayRank: Number(rank[1]),
            title: firstLabel(el, ":scope > span + div.flex-1.truncate"),
          });
        }
      }
      const base = "thought-" + (safeId(root.dataset.messageId) || "step");
      let key = base,
        n = 1;
      while (keys.has(key)) key = base + "-" + ++n;
      keys.add(key);
      panels.set(root, {
        key,
        trigger,
        tools,
        step: searchStep(title, counts, queries, results),
      });
    }
    return panels;
  }
  function thoughtSearchDisclosures(row) {
    if (deepseek || web) return [];
    const container = thoughtDisclosure(row);
    if (!container?.expanded) return [];
    const states = [];
    for (const [root, { trigger, tools, step }] of thoughtSearchPanels(row)) {
      if (!container.root.contains(root)) continue;
      states.push({
        trigger,
        root,
        expanded:
          tools.length > 0 || trigger.getAttribute("aria-expanded") === "true",
        ready:
          (step.expectedQueries == null ||
            step.queries.length === step.expectedQueries) &&
          (step.expectedResults == null ||
            (step.results.length === step.expectedResults &&
              step.results.every(
                (r, i) => r.url && r.title && r.displayRank === i + 1,
              ))),
        signature: searchSignature(step),
      });
    }
    return states;
  }
  function searchSignature(step) {
    return JSON.stringify([
      step.queries,
      step.results.map((r) => [r.displayRank, r.url, r.title]),
    ]);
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
  // only after a trusted click in the owning reply or its scoped automatic
  // disclosure. A pre-existing list can belong to another reply.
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
  const virtualItem = (row) =>
    row.closest("[data-virtual-list-item-key]")?.dataset.virtualListItemKey;
  function portalRow() {
    if (!portal) return null;
    const { row, trigger, path, key, until } = portal;
    if (
      path !== location.pathname ||
      !row.contains(trigger) ||
      (row.dataset.messageId || row.dataset.msgId) !== key ||
      (deepseek && virtualItem(row) !== portal.item) ||
      !visible(row) ||
      !visible(trigger) ||
      Date.now() > until
    ) {
      portal = null;
      return null;
    }
    return row;
  }
  function externalCards(root) {
    return all(
      root || document,
      root
        ? ":scope > .ds-scroll-area a[href]:has(.search-view-card__title)"
        : dsCards,
    ).filter(
      (n) =>
        !n.parentElement.closest(dsCards) &&
        !n.closest(
          rowSelector + ",nav,form,pre,code,[contenteditable=true],[role=menu]",
        ) &&
        visible(n),
    );
  }
  function dsDrawers() {
    const roots = [];
    for (const heading of all(
      document,
      ".scrollable[aria-hidden=false] > div > div > [role=heading]",
    )) {
      const root = heading.parentElement.parentElement;
      if (
        root.closest(
          rowSelector + ",nav,form,pre,code,[contenteditable=true],[role=menu]",
        ) ||
        !visible(root) ||
        !/^(?:搜索结果|Search results)$/i.test(label(heading))
      )
        continue;
      roots.push(root);
    }
    return roots;
  }
  // Snapshot the specific root opened by this action. A different drawer,
  // including a replacement with the same title, has no such association.
  function dsBoundRoot(row) {
    if (portalRow() !== row) return null;
    const roots = dsDrawers();
    if (roots.length !== 1) return null;
    const root = roots[0];
    if (portal.root && portal.root !== root) return null;
    if (all(root, ":scope > .ds-scroll-area").length !== 1) return null;
    portal.root = root;
    return root;
  }
  function safeDisclosure(row, trigger) {
    return (
      trigger instanceof HTMLElement &&
      fromProcess(row, trigger) &&
      !trigger.closest(
        "a,[role=link],:disabled,[aria-disabled=true],[data-url],[data-copy-href],form,[formaction]",
      ) &&
      !trigger.querySelector(
        "a,[role=link],input,select,textarea,form,[data-url],[data-copy-href]",
      )
    );
  }
  function dsFooter(row) {
    const answer = all(row, dsAnswer + "," + body).find(
      (n) => owner(row, n) && !n.closest(thought),
    );
    if (!answer) return null;
    const controls = dsControls(row).filter(
      (n) =>
        !label(n).match(dsCount)?.[1] &&
        !n.closest(thought) &&
        answer.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING &&
        safeDisclosure(row, n),
    );
    return controls.length === 1 ? controls[0] : null;
  }
  function beginSearchDisclosure(trigger) {
    if (!deepseek || !(trigger instanceof HTMLElement)) return false;
    const row = trigger.closest(rowSelector);
    if (
      !row ||
      !row.matches(".ds-message") ||
      !visible(row) ||
      row.closest(excluded + ",pre,code," + thought) ||
      dsRole(row) !== "assistant" ||
      dsFooter(row) !== trigger ||
      portalRow() ||
      dsDrawers().length ||
      externalCards().length
    )
      return false;
    portal = {
      row,
      trigger,
      automatic: true,
      item: virtualItem(row),
      key: row.dataset.messageId || row.dataset.msgId,
      path: location.pathname,
      until: Date.now() + 12000,
    };
    return true;
  }
  function endSearchDisclosure(trigger) {
    if (portal?.automatic && portal.trigger === trigger) portal = null;
  }
  function searchDisclosures(row, message) {
    if (
      web ||
      !row?.matches(rowSelector) ||
      !visible(row) ||
      row.closest(excluded + ",pre,code," + thought) ||
      row.parentElement?.closest(rowSelector)
    )
      return [];
    function state(trigger, id, step, expanded, root) {
      const saved = message?.steps?.find(
        (s) =>
          s.id === id &&
          s.provenance === "原页" &&
          s.kind === "search" &&
          compatible(s, step),
      );
      const { expectedResults, expectedQueries } = step;
      const count = (source) =>
        new Set(
          (source?.results || [])
            .filter(
              (r) =>
                r.url &&
                r.title &&
                r.displayRank > 0 &&
                r.displayRank <= expectedResults,
            )
            .map((r) => r.displayRank),
        ).size;
      const complete = (source) =>
        source &&
        (expectedQueries == null ||
          source.queries.length === expectedQueries) &&
        (expectedResults == null ||
          (count(source) === expectedResults &&
            source.results.length === expectedResults));
      const signature = searchSignature(step);
      return {
        trigger,
        id,
        expanded,
        root,
        signature,
        listed:
          expectedResults > 0 &&
          step.results.length === expectedResults &&
          step.results.every((r, i) => r.displayRank === i + 1 && r.title) &&
          (expectedQueries == null || step.queries.length === expectedQueries),
        ready: !!(complete(saved) || complete(step)),
        expectedResults,
        expectedQueries,
        savedResults: count(saved),
        savedQueries: saved?.queries.length || 0,
      };
    }
    if (deepseek) {
      if (dsRole(row) !== "assistant") return [];
      const trigger = dsFooter(row);
      if (!trigger) return [];
      const step = dsSearch(row, dsControls(row), new Set());
      if (!step?.expectedResults) return [];
      const root = dsBoundRoot(row);
      const expanded =
        !!root ||
        trigger.getAttribute("aria-expanded") === "true" ||
        !!step.results.length ||
        !!dsDrawers().length ||
        !!externalCards().length;
      return [state(trigger, "search-deepseek", step, expanded, root)];
    }
    if (!row.matches("[data-testid=receive_message]")) return [];
    const panels = doubaoPanels(row);
    const states = [];
    for (const [panel, { trigger, counts }] of panels) {
      if (
        !counts ||
        (!Number(counts[1]) && !Number(counts[2])) ||
        !safeDisclosure(row, trigger) ||
        !trigger.matches(
          ".cursor-pointer.select-none,[data-copy-ignore].cursor-pointer,button,[role=button],summary",
        )
      )
        continue;
      const step = readPanel(panel, row, panels);
      const expanded =
        trigger.getAttribute("aria-expanded") === "true" ||
        all(panel, ":scope > div[class*=container-]").some(visible) ||
        !!step.queries.length ||
        !!step.results.length;
      states.push(
        state(trigger, "search-" + panelKeys.get(panel), step, expanded, panel),
      );
    }
    return states;
  }
  function onAction(event) {
    if (
      (!deepseek && !web) ||
      event.type !== "click" ||
      !event.isTrusted ||
      !(event.target instanceof Element)
    )
      return;
    portal = null;
    const el = event.target;
    const row = el.closest(rowSelector);
    if (web) {
      const trigger = el.closest("[aria-controls],[aria-describedby]");
      if (
        !row ||
        !trigger ||
        !visible(trigger) ||
        trigger.closest(rowSelector) !== row ||
        trigger.closest(thought + ",nav,form,pre,code,[role=menu]") ||
        !row.matches(
          "[data-turn-response],[data-turn=assistant],[data-message-author-role=assistant],model-response,response-container",
        ) ||
        (!trigger.matches(badges) &&
          !/^(?:Sources?|来源|资料来源|信息来源|查看来源|查看资料来源)$/i.test(
            trigger.getAttribute("aria-label") || label(trigger),
          ))
      )
        return;
      portal = {
        row,
        trigger,
        key: row.dataset.messageId || row.dataset.msgId,
        path: location.pathname,
        until: Date.now() + 12000,
      };
      return;
    }
    if (!row || dsRole(row) !== "assistant" || !visible(row)) return;
    const controls = dsControls(row);
    const trigger = controls.find(
      (n) =>
        n === el ||
        (n.parentElement === el && el !== row) ||
        n.closest("button,[role=button]")?.contains(el),
    );
    if (!trigger || dsDrawers().length || externalCards().length) return;
    portal = {
      row,
      trigger,
      item: virtualItem(row),
      key: row.dataset.messageId || row.dataset.msgId,
      path: location.pathname,
      until: Date.now() + 12000,
    };
  }
  // Source panels may be portalled outside the conversation. Use only the
  // clicked reply's unique accessibility association. An open drawer in
  // another turn, a global source list or a generic dialog is not evidence.
  function webPortal(row) {
    if (!row || portalRow() !== row) return;
    const trigger = portal.trigger;
    const attr = trigger.hasAttribute("aria-controls")
      ? "aria-controls"
      : "aria-describedby";
    const id = trigger.getAttribute(attr);
    if (!id || /\s/.test(id) || id.length > 160) return;
    const panel = document.getElementById(id);
    if (
      !panel ||
      !visible(panel) ||
      panel.closest(
        rowSelector + ",nav,form,pre,code,[contenteditable=true]",
      ) ||
      (!panel.matches(webList + ",[role=tooltip]") &&
        !panel.querySelector(webItem + "," + webList)) ||
      all(document, "#" + CSS.escape(id)).length !== 1 ||
      all(document, "[aria-controls],[aria-describedby]").filter(
        (n) =>
          n.getAttribute("aria-controls") === id ||
          n.getAttribute("aria-describedby") === id,
      ).length !== 1
    )
      return;
    return panel;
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
        2000,
      ),
      site: firstLabel(
        el,
        ".search-view-card__site,.site,.site_logo_back + span:not(.ds-markdown-cite)",
      ),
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
      ) {
        const root = dsBoundRoot(row);
        if (root) cards.push(...externalCards(root));
        else if (!portal?.automatic && !portal?.root && !dsDrawers().length)
          cards.push(...externalCards());
      }
    }
    if (!controls.length && !words.length && !cards.length) return;
    const results = rankedResults(
      cards.map((el) => dsResult(el, expected)),
      expected,
    );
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
      const heading =
        firstLabel(row, ".ds-think-header,.ds-thinking-header") ||
        label(dsThoughtTrigger(row));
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
      if (!count && heading) gaps.add(missingThought);
    }
    for (const node of [...parts.keys()].sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    )) {
      const [value, key] = parts.get(node);
      add(value, node, key);
    }
  }
  const webList =
    "[data-testid=search-results],[data-testid=sources-panel],[data-test-id=sources-panel],sources-list,sources-carousel,sources-panel,.sources-list";
  const webItem =
    "[data-testid=search-result],[data-testid=source-card],[data-test-id=search-result],[data-test-id=source-card],source-card,grounding-source,.source-card";
  const webQuery =
    "[data-testid=search-query],[data-test-id=search-query],search-query,.search-query";
  // In ChatGPT both speakers share a turn. Its expanded transcript is a
  // sibling of the answer, never a reason to read the full conversation.
  function historyTurn(row) {
    if (!chatgpt || !row.matches("[data-turn-response]")) return;
    const turn = row.closest("[data-talvt-turn-state]");
    if (!turn) return;
    const sameTurn = (n) =>
      n.closest("[data-talvt-turn-state]") === turn &&
      !n.closest(excluded + ",pre,code") &&
      visible(n);
    const replies = all(turn, "[data-turn-response]").filter(sameTurn);
    if (replies.length === 1 && replies[0] === row) return turn;
  }
  function openHistory(row, turn = historyTurn(row)) {
    if (!turn) return [];
    return all(turn, "[data-history-section][data-open=true]").filter(
      (n) =>
        n.closest("[data-talvt-turn-state]") === turn &&
        !n.closest(excluded + ",pre,code") &&
        visible(n) &&
        (!n.closest(rowSelector) || n.closest(rowSelector) === row),
    );
  }
  function historyThoughts(sections) {
    return sections.flatMap((section) =>
      all(section, "[data-transcript-key^=chatgpt-reasoning-group]").filter(
        (node) =>
          node.closest("[data-history-section]") === section &&
          !node.closest(excluded + ",pre,code") &&
          visible(node),
      ),
    );
  }
  // DeepSeek currently uses generated class names and no button role.
  // The timer belongs to its own control between two icons above the
  // answer. Never promote a matching span from Markdown or a source card.
  function dsThoughtTrigger(row) {
    if (!row.matches(".ds-message") || dsRole(row) !== "assistant") return;
    const answer = row.querySelector(":scope > " + dsAnswer);
    const panel = answer?.previousElementSibling;
    if (!panel || !visible(answer) || !panel.matches("div")) return;
    const timers = all(
      panel,
      ":scope > div > div > div.ds-icon:has(svg) + span:has(+ div.ds-icon svg)",
    ).filter(
      (n) =>
        safeDisclosure(row, n) &&
        !n.closest(".ds-think-content," + dsCards) &&
        getComputedStyle(n).cursor === "pointer" &&
        /^(?:已(?:深度)?思考(?:\s*[（(]用时\s*(?:\d+\s*分(?:钟)?\s*)?\d+(?:\.\d+)?\s*秒[）)])?|Thought for \d+(?:\.\d+)? seconds?)$/i.test(
          label(n),
        ),
    );
    return timers.length === 1 ? timers[0] : null;
  }

  // Only report the page's own disclosure, never a prose button or a
  // generic "More" action. Callers still decide whether a live, authorized
  // answer can be opened. No simulated events or visibility changes here.
  function thoughtDisclosure(row) {
    if (
      !row?.matches(rowSelector) ||
      !visible(row) ||
      row.closest(excluded + ",pre,code," + thought) ||
      row.parentElement?.closest(rowSelector)
    )
      return null;
    let trigger, root, details;
    let expanded = false;
    const unique = (scope, selector) => {
      const candidates = all(scope, selector).filter(visible);
      return candidates.length === 1 ? candidates[0] : null;
    };
    if (chatgpt) {
      root = historyTurn(row);
      if (!root || root.dataset.talvtTurnState !== "complete") return null;
      trigger = unique(
        root,
        "[data-turn-recap=initial] button[data-turn-disclosure-button]:is([aria-expanded=true],[aria-expanded=false])",
      );
      if (
        !trigger ||
        trigger.closest("[data-talvt-turn-state]") !== root ||
        trigger.closest(rowSelector + ",[data-history-section]") ||
        !/^(?:已?思考|已?推理|thought\b|reasoned\b|reasoning\b)/i.test(
          trigger.innerText.trim(),
        )
      )
        return null;
      const sections = openHistory(row, root).filter(
        (section) => section.dataset.historySection === "recap:initial",
      );
      expanded = sections.length > 0;
      details = historyThoughts(sections);
    } else if (deepseek) {
      trigger = dsThoughtTrigger(row);
      if (!trigger) return null;
      root = trigger.parentElement.parentElement.parentElement;
      details = all(root, ".ds-think-content").filter(
        (node) =>
          owner(row, node) && !node.parentElement.closest(".ds-think-content"),
      );
    } else if (gemini) {
      if (!row.matches("model-response,response-container")) return null;
      root = unique(row, "model-thoughts");
      if (!root || !fromProcess(row, root)) return null;
      trigger = unique(
        root,
        "button:is([aria-expanded=true],[aria-expanded=false])",
      );
      if (
        !safeDisclosure(row, trigger) ||
        trigger.closest(".thoughts-content,.markdown,thinking-overlay") ||
        !/^(?:(?:show|hide) (?:thinking|thoughts)|(?:显示|展开|收起|隐藏|查看)思考(?:过程|详情)?)$/i.test(
          trigger.getAttribute("aria-label")?.trim() || label(trigger),
        )
      )
        return null;
      details =
        trigger.getAttribute("aria-expanded") === "true"
          ? all(root, ".thoughts-content,message-content").filter(
              (node) =>
                owner(row, node) &&
                !node.parentElement.closest(
                  ".thoughts-content,message-content",
                ),
            )
          : [];
    } else {
      if (!row.matches("[data-testid=receive_message]")) return null;
      root = unique(row, ".message-node-cot-summary");
      if (!root || !fromProcess(row, root)) return null;
      trigger = unique(
        root,
        '[class*="thinking-box-root"] [data-thinking-box=content] > [data-thinking-box=title] div[class*="group/thinking-title"].cursor-pointer.select-none:has(> span[data-thinking-box=title-icon])',
      );
      if (
        !safeDisclosure(row, trigger) ||
        !/^(?:已完成思考|已思考|思考完成)/.test(label(trigger))
      )
        return null;
      details = all(root, "[data-thinking-box=step-message]").filter((node) =>
        owner(row, node),
      );
    }
    if (
      !(trigger instanceof HTMLElement) ||
      trigger.parentElement.closest(excluded + ",pre,code," + body) ||
      trigger.closest(
        "a,[role=link],:disabled,[aria-disabled=true],[data-url],[data-copy-href],form,[formaction],[form]",
      ) ||
      trigger.querySelector(
        "a,[role=link],input,select,textarea,form,[data-url],[data-copy-href],button",
      )
    )
      return null;
    const parts = details.map((node) => {
      const { text, links } = content([node], new Set(), new Set(), true);
      return [text.trim(), links.map((link) => link.url)];
    });
    return {
      trigger,
      root,
      expanded:
        expanded ||
        details.length > 0 ||
        trigger.getAttribute("aria-expanded") === "true",
      ready: parts.length > 0 && parts.every(([text]) => !!text),
      signature: JSON.stringify(parts),
    };
  }
  function historySearch(root, own, summaries, browsed) {
    const groups = new Set();
    const tool = ".chatgpt-dil-tool-group [data-dil-response]";
    const outsideTool =
      "pre,code,[data-markdown-text-style],.markdown,[data-transcript-key^=chatgpt-reasoning-group]";
    for (const action of all(
      root,
      "button[aria-label],[data-dil-response] button[data-d-component]",
    )) {
      if (
        action.closest("[data-history-section]") !== root ||
        action.closest(outsideTool)
      )
        continue;
      // A real tool may be wrapped by a citation or thinking UI.
      const group = action.closest(tool);
      const pressable =
        group && action.matches("button[data-d-component=pressable]");
      if (
        pressable ? !visible(action) || action.closest(excluded) : !own(action)
      )
        continue;
      // A custom activity title belongs only to the dedicated tool
      // button. It describes an action, never an exact search query.
      const name = action.getAttribute("aria-label")?.trim() || label(action);
      const activity =
        pressable &&
        action.hasAttribute("aria-label") &&
        /^(?:(?:正在|已)?(?:浏览|搜索)\s*|(?:browsing|browsed|searching|searched)\s+)\S[^\r\n]{0,199}$/i.test(
          name,
        );
      if (
        !activity &&
        !/^(?:已搜索网页|正在搜索网页|已浏览网页|Searched the web|Searching the web|Browsed the web)$/i.test(
          name,
        )
      )
        continue;
      if (!summaries.includes(name)) summaries.push(name);
      if (group) groups.add(group);
    }
    for (const a of all(root, tool + " a[href]")) {
      if (
        !groups.has(a.closest(tool)) ||
        !own(a) ||
        a.closest(outsideTool + ",p," + webList + "," + webItem) ||
        !/^https?:\/\//i.test(a.getAttribute("href"))
      )
        continue;
      const url = href(a);
      const title = label(a);
      if (url && title && !browsed.some((r) => r.url === url))
        browsed.push({ url, title, observedOrder: browsed.length + 1 });
    }
  }
  // Identity is local to this page and survives cloning a snapshot. The
  // store's allowlist deliberately omits this transient observation key.
  const chipIds = new WeakMap();
  let nextChipId = 0;
  function chipId(chip) {
    if (!chipIds.has(chip)) chipIds.set(chip, ++nextChipId);
    return chipIds.get(chip);
  }
  // A Gemini citation exposes its actual links only while the nested
  // source dialog is visible. Never treat that dialog's text as prose.
  function inlineCards(chip) {
    const toggle = chip.querySelector(
      "button[aria-haspopup=dialog][aria-expanded=true]",
    );
    if (!toggle || !visible(toggle)) return [];
    const items = [];
    for (const a of all(
      chip,
      "[role=dialog].hover-card-container inline-source-card a[href]",
    )) {
      if (
        !visible(a) ||
        a.closest("source-inline-chip") !== chip ||
        a.closest(thought + ",nav,form,pre,code")
      )
        continue;
      const url = href(a);
      if (url)
        items.push({
          url,
          title: firstLabel(a, ".title") || label(a),
          snippet: firstLabel(a, ".snippet"),
          site: firstLabel(a, ".path-text"),
        });
    }
    return items;
  }
  const chipCount = /[+＋]\s*(\d{1,4})\s*$/;
  const expectedSources = (name) => 1 + Number(name.match(chipCount)?.[1] || 0);
  const savedSources = (link) =>
    link
      ? new Set(
          (link.targets?.length ? link.targets : [link])
            .map((t) => t.url)
            .filter(Boolean),
        ).size
      : 0;
  function geminiChipState(chip, message) {
    if (!gemini || !chip?.matches("source-inline-chip")) return null;
    const row = chip.closest(rowSelector);
    const button = chip.querySelector(
      "button[aria-haspopup=dialog][aria-expanded]",
    );
    if (
      !row?.matches("model-response,response-container") ||
      !owner(row, chip) ||
      chip.closest(thought) ||
      !chip.closest(body + ",.markdown,.response-content") ||
      !button ||
      !visible(button) ||
      button.closest("source-inline-chip") !== chip
    )
      return null;
    const name = label(button);
    const expected = expectedSources(name);
    const expanded = button.getAttribute("aria-expanded") === "true";
    const cards = expanded ? inlineCards(chip) : [];
    const urls = [...new Set(cards.map((c) => c.url))];
    const ready =
      urls.length >= expected &&
      cards.every((c) => c.title) &&
      !all(chip, "[aria-busy=true],[role=progressbar]").some(visible) &&
      all(chip, "[role=dialog].hover-card-container inline-source-card").filter(
        visible,
      ).length <= cards.length;
    const key = chipId(chip);
    const link = message?.links?.find(
      (l) =>
        l.chipId === key &&
        l.kind === "citation" &&
        l.match === "direct" &&
        l.label === name &&
        JSON.stringify(l.sourceIds) === JSON.stringify(sourceIds(chip)),
    );
    return { expanded, ready, urls, saved: savedSources(link), expected };
  }
  // ChatGPT reuses the same anchor for a whole carousel. Only the copy
  // reference within this answer identifies the occurrence; the href and
  // the displayed publisher both change when the reader advances a page.
  const gptTrigger =
    "a[data-testid=chatgpt-citation][aria-haspopup=dialog][aria-expanded][href]";
  const gptReferences = new WeakMap();
  function gptSource(chip) {
    if (!chatgpt || !chip?.matches(gptTrigger)) return null;
    const row = chip.closest(rowSelector);
    const wrapper = chip.closest("[data-chatgpt-copy-reference]");
    const ref = safeId(wrapper?.dataset.chatgptCopyReference);
    const url = href(chip);
    if (
      !url ||
      !ref ||
      !row?.matches("[data-turn-response]") ||
      !owner(row, chip) ||
      chip.closest(thought + ",[data-history-section]") ||
      !chip.closest("[data-response-body]") ||
      wrapper.closest(rowSelector) !== row ||
      wrapper.querySelectorAll(gptTrigger).length !== 1
    )
      return null;
    const expanded = chip.getAttribute("aria-expanded") === "true";
    const aria = chip.getAttribute("aria-label") || "";
    const name = label(chip);
    const more = Number(
      aria
        .match(/(?:另外\s*(\d{1,4})\s*个来源|(\d{1,4})\s+more sources?)$/i)
        ?.slice(1)
        .find(Boolean) || 0,
    );
    const expected = Math.max(expectedSources(name), more + 1);
    const site = name.replace(chipCount, "").trim();
    const description = aria.match(
      /^(.+?)[,，]\s*(https?:\/\/.+?)(?:[,，]\s*(?:另外\s*\d+\s*个来源|\d+\s+more sources?))?$/i,
    );
    const title =
      description && safeURL(description[2]) === url
        ? clean(
            description[1].startsWith(site + ": ")
              ? description[1].slice(site.length + 2)
              : description[1],
          ).slice(0, 500)
        : "";
    const turn = row.closest("[data-turn-key]")?.dataset.turnKey;
    let refs = gptReferences.get(row);
    if (!refs || refs.turn !== turn || refs.path !== location.pathname) {
      refs = { turn, path: location.pathname, entries: new Map() };
      gptReferences.set(row, refs);
    }
    let first = refs.entries.get(ref);
    if (!first) {
      first = { url, site, title, total: expected };
      refs.entries.set(ref, first);
    }
    const key = chipId(first);
    const id = expanded && chip.getAttribute("aria-controls");
    let dialog =
      id && id.length <= 160 && !/\s/.test(id)
        ? document.getElementById(id)
        : null;
    if (
      dialog &&
      (!dialog.matches("[role=dialog][data-state=open]") ||
        !visible(dialog) ||
        dialog.closest(
          rowSelector + ",nav,form,aside,pre,code,[contenteditable=true]",
        ) ||
        (dialog.hasAttribute("aria-label") &&
          dialog.getAttribute("aria-label") !== aria) ||
        all(document, "#" + CSS.escape(id)).length !== 1 ||
        all(document, "[aria-controls]").filter(
          (n) => n.getAttribute("aria-controls") === id,
        ).length !== 1)
    )
      dialog = null;
    let card,
      index = 1;
    if (dialog) {
      const inside = (node) =>
        visible(node) &&
        node.closest("[role=dialog]") === dialog &&
        !node.closest(
          "button,[role=button],nav,form,aside,pre,code,[role=menu]",
        );
      const pages = all(dialog, "span")
        .filter((n) => !n.closest("a") && inside(n))
        .map((n) => label(n).match(/^(\d{1,4})\s*\/\s*(\d{1,4})$/))
        .filter(Boolean);
      const page = pages[0];
      const candidates = all(dialog, "a[href]").filter(
        (n) => inside(n) && href(n) === url,
      );
      if (page && +page[1] > 0 && +page[1] <= +page[2]) {
        index = Number(page[1]);
        first.total = Math.max(first.total, Number(page[2]));
      }
      if (
        candidates.length === 1 &&
        (first.total === 1 ||
          (page && +page[2] === first.total && +page[1] === index)) &&
        (index === 1) === (url === first.url) &&
        !all(dialog, "[aria-busy=true],[role=progressbar]").some(visible)
      ) {
        const spans = all(candidates[0], ":scope > span").filter(visible);
        const heading = label(spans[1]) || title;
        if (heading)
          card = {
            url,
            title: heading,
            site: label(spans[0]) || site,
            snippet: label(spans[2], 2000),
          };
      }
    }
    if (url === first.url) {
      if (site) first.site = site;
      first.title = card?.title || first.title || title;
      first.total = Math.max(first.total, expected);
    }
    return {
      first,
      key,
      card,
      expanded,
      dialog,
      index,
      total: first.total,
      url,
    };
  }
  function chatgptChipState(chip, message) {
    const source = gptSource(chip);
    if (!source) return null;
    const { key, expanded, dialog, index, total, url, card } = source;
    const link = message?.links?.find(
      (l) => l.chipId === key && l.kind === "citation" && l.match === "direct",
    );
    return {
      expanded,
      ready: !!card,
      dialog,
      index,
      total,
      url,
      saved: savedSources(link),
    };
  }
  // Only dedicated, rendered UI supplies queries and source cards. Ordinary
  // answer links and text such as "I searched..." remain in the answer.
  function webProcess(row, allow, skip, gaps, add) {
    const queries = [],
      results = [],
      browsed = [],
      summaries = [];
    const panel = webPortal(row);
    const history = openHistory(row);
    for (const section of history) skip.add(section);
    for (const root of [row, ...history, ...(panel ? [panel] : [])]) {
      const own = (n) => {
        if (n.closest(thought + ",pre,code," + badges)) return false;
        if (root === row)
          return owner(row, n) && !n.closest("[data-history-section]");
        if (root !== panel && n.closest("[data-history-section]") !== root)
          return false;
        // A portal may itself be a dialog. Never accept nested dialogs,
        // navigation or another chat inside it.
        const boundary = n.closest(excluded);
        return (
          visible(n) &&
          !n.closest(rowSelector) &&
          (!boundary || boundary === root || !root.contains(boundary))
        );
      };
      if (history.includes(root)) historySearch(root, own, summaries, browsed);
      for (const n of all(
        root,
        webList + "," + webQuery + "," + webItem + ",a[href]",
      )) {
        if (n.matches("a[href]") && !n.closest(webItem + "," + webList))
          continue;
        if (!own(n)) continue;
        if (n.matches(webList)) {
          skip.add(n);
          continue;
        }
        if (n.matches(webQuery)) {
          skip.add(n);
          const q = label(n, 5000);
          if (q && !n.parentElement.closest(webQuery)) queries.push(q);
          continue;
        }
        if (n.parentElement.closest(webItem)) continue;
        skip.add(n);
        const card = result(n, own);
        if (card.url || card.sourceId) {
          // A headline beginning in "1." does not establish a source rank.
          if (!n.dataset.rank) card.displayRank = null;
          card.observedOrder = results.length + 1;
          results.push(card);
        }
      }
    }
    if (chatgpt) {
      for (const chip of all(row, gptTrigger)) {
        const source = gptSource(chip);
        if (!source?.card || results.some((r) => r.url === source.url))
          continue;
        results.push({ ...source.card, observedOrder: results.length + 1 });
      }
    }
    if (gemini) {
      // The same overlay can display a tool status and a thought together.
      // Only the exact public status is independent of the thought setting.
      for (const overlay of all(row, "thinking-overlay")) {
        if (!owner(row, overlay) || overlay.closest("message-content"))
          continue;
        for (const part of [
          overlay,
          ...all(
            overlay,
            ".thinking-text,.animated-thinking-content > span,[role=status],:scope > span",
          ),
        ]) {
          if (
            !owner(row, part) ||
            part.closest("model-thoughts,.thoughts-content,pre,code")
          )
            continue;
          const status = label(part, 64);
          if (
            !/^(?:Searching the web|Searched the web|Searching Google|(?:正在|已)(?:搜索(?:网页|网络)|联网搜索))(?:…|\.{3})?$/i.test(
              status,
            )
          )
            continue;
          skip.add(part);
          if (!summaries.includes(status)) summaries.push(status);
          if (part === overlay) break;
        }
      }
      for (const chip of all(row, "source-inline-chip")) {
        if (!owner(row, chip) || chip.closest(thought)) continue;
        for (const item of inlineCards(chip)) {
          if (!results.some((r) => r.url === item.url))
            results.push({ ...item, observedOrder: results.length + 1 });
        }
      }
    }
    if (allow) {
      const pieces = new Set(
        all(row, thought).filter(
          (n) =>
            !n.parentElement.closest(thought) &&
            !n.closest("pre,code,[data-history-section]"),
        ),
      );
      for (const node of historyThoughts(history)) pieces.add(node);
      panelIds(pieces);
      for (const node of pieces) {
        if (
          !owner(row, node) &&
          !(
            history.includes(node.closest("[data-history-section]")) &&
            !node.closest(excluded + "," + rowSelector) &&
            visible(node)
          )
        )
          continue;
        if (skip.has(node)) continue;
        if (
          gemini &&
          node.matches("model-thoughts") &&
          all(node, "button[aria-expanded=false]").some(
            (button) =>
              !button.closest("message-content,.thoughts-content,.markdown"),
          )
        )
          continue;
        // During a fade the outgoing and incoming activity labels can
        // coexist. Keep each visible label separate, including its timing.
        const animated =
          gemini && node.matches("thinking-overlay")
            ? all(node, ".animated-thinking-content > span").filter((n) =>
                owner(row, n),
              )
            : [];
        const parts = animated.length > 1 ? animated : [node];
        for (const [i, part] of parts.entries()) {
          const info = content([part], skip, gaps, true);
          if (!info.text.trim()) continue;
          add(
            { kind: "thought", title: "页面展示的思考", ...info },
            node,
            (gemini && node.matches("thinking-overlay")
              ? "web-summary-"
              : "web-detail-") +
              panelKeys.get(node) +
              (i ? "." + (i + 1) : ""),
          );
        }
      }
    }
    if (queries.length || results.length || summaries.length)
      add(
        {
          kind: "search",
          title:
            web && !queries.length && !summaries.length
              ? "引用来源"
              : "检索与来源",
          text: summaries.join("\n"),
          queries,
          results,
          expectedQueries: null,
          expectedResults: null,
        },
        null,
        "web",
      );
    if (browsed.length)
      add(
        {
          kind: "search",
          title: "浏览网页",
          text: "",
          queries: [],
          results: browsed,
          expectedQueries: null,
          expectedResults: null,
        },
        null,
        "browse-web",
      );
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
    if (chatgpt && citation) {
      const source = gptSource(el);
      if (source) {
        const { first, card, key, total, index } = source;
        const initial = {
          url: first.url,
          title: first.title,
          observedOrder: 1,
        };
        return {
          kind: "citation",
          chipId: key,
          sourceIds: sourceIds(el),
          label: first.site + (total > 1 ? "\n+" + (total - 1) : ""),
          url: first.url,
          title: first.title,
          ...(card &&
            index > 1 && {
              targets: [
                initial,
                { url: card.url, title: card.title, observedOrder: index },
              ],
            }),
        };
      }
    }
    const chip = gemini && el.matches("source-inline-chip");
    const inner = chip
      ? []
      : all(el, targets).filter(
          (n) =>
            visible(n) &&
            !n.closest(excluded) &&
            (!web || n.closest(thought) === el.closest(thought)),
        );
    const addresses = !chip && el.matches(targets) ? [el] : inner;
    const urls = [...new Set(addresses.map(href).filter(Boolean))];
    // Only a unique, explicitly related, visible tooltip can supply a URL
    // on hover. Never sample other open drawers elsewhere on the page.
    let hover;
    const direct = chip ? inlineCards(el) : [];
    if (chip) {
      hover = direct[0];
      for (const { url } of direct) if (!urls.includes(url)) urls.push(url);
    }
    if (!chip && citation && !urls.length) {
      if (web && portal?.trigger === el) {
        const panel = webPortal(el.closest(rowSelector));
        const anchors =
          panel &&
          all(panel, "a[href]").filter(
            (a) =>
              visible(a) &&
              !a.closest(rowSelector + ",nav,form,pre,code," + thought),
          );
        if (anchors?.length === 1) {
          hover = result(anchors[0]);
          if (hover.url) urls.push(hover.url);
        }
      }
      const id = el.getAttribute("aria-describedby");
      if (!urls.length && id && !/\s/.test(id) && id.length <= 160) {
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
      ...(chip && { chipId: chipId(el) }),
      label:
        (chip && label(el.querySelector("button[aria-haspopup=dialog]"))) ||
        label(el) ||
        clean(el.getAttribute("aria-label")).slice(0, 250),
      title: clean(el.dataset.copyLabel || el.title || hover?.title).slice(
        0,
        500,
      ),
      url: urls[0] || "",
      ...(urls.length > 1 && {
        targets: urls.map((url) => ({
          url,
          title: direct.find((c) => c.url === url)?.title || "",
        })),
      }),
      ...(citation && { sourceIds: sourceIds(el) }),
    };
  }

  // Doubao sometimes prints literal <sup> tags around numbered anchors.
  // Require both text delimiters and a direct anchor at EVERY number in
  // the same answer. Keep spelling, offsets and ordinary numeric links.
  function doubaoSuperscripts(text, marks) {
    const pattern =
      /<sup>\s*(?:\d{1,4}|\[\s*(?:\d{1,4}(?:\s*,\s*\d{1,4})*|"\d{1,4}"(?:\s*,\s*"\d{1,4}")*)\s*\])\s*<\/sup>/g;
    const scope = (mark) =>
      mark?.node.closest("[data-testid=message_text_content]");
    for (const match of text.matchAll(pattern)) {
      const start = match.index,
        end = start + match[0].length - "</sup>".length;
      const root = scope(marks.get(start));
      if (
        !root?.closest(rowSelector)?.matches("[data-testid=receive_message]") ||
        scope(marks.get(end)) !== root
      )
        continue;
      const group = [];
      for (const number of match[0].matchAll(/\d+/g)) {
        const mark = marks.get(start + number.index);
        if (
          !Number(number[0]) ||
          mark?.link?.label !== number[0] ||
          scope(mark) !== root
        ) {
          group.length = 0;
          break;
        }
        group.push(mark);
      }
      for (const { node, link } of group) {
        link.kind = "citation";
        link.sourceIds = sourceIds(node);
      }
    }
  }
  // Traverse a visible subtree once, recording occurrence offsets against
  // exactly the sanitized string we return. Never search repeated phrases.
  function content(roots, skip, gaps, process = false) {
    const links = [];
    const superscripts = !web && !deepseek && !process ? new Map() : null;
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
        if (superscripts && !literal && !inLink && value.includes("sup>"))
          for (const match of value.matchAll(/<\/?sup>/g))
            superscripts.set(text.length - value.length + match.index, {
              node: node.parentElement,
            });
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
      // A lazily mounted call can precede its heading. Never merge its
      // URLs or list text into a paragraph while waiting for the header.
      if (
        (!process && node.matches(thought)) ||
        (process && !web && !deepseek && node.matches(thoughtTool)) ||
        node.matches(cards)
      )
        return null;
      // Gemini places an empty, styled superscript beside its real chip.
      // It neither contributes text nor denotes a separate citation.
      if (
        gemini &&
        name === "source-footnote" &&
        !node.querySelector("a[href],source-inline-chip") &&
        !label(node)
      )
        return null;
      if (
        deepseek &&
        node.matches(
          ".ds-icon-button,.ds-message-actions,.ds-action-bar,[role=button]:not(.ds-markdown-cite)",
        )
      )
        return null;
      // Gemini marks the cited prose (sometimes a whole paragraph) with
      // numbered spans. Only the adjacent source chip is an actual marker.
      const citedProse =
        gemini &&
        name === "span" &&
        /(?:^|\s)citation-(?:end-)?\d+(?:\s|$)/.test(node.className);
      let badge =
        (!citedProse && node.matches(badges)) ||
        (deepseek &&
          name === "a" &&
          (/^\d{1,4}$/.test(node.getAttribute("aria-label")) ||
            node.querySelector(".ds-markdown-cite"))) ||
        (name === "sup" && !!node.querySelector(targets + "," + badges));
      if (
        chatgpt &&
        badge &&
        (node.matches("a[data-inline-mention-interactive]") ||
          (name !== "a" &&
            node.querySelector(
              gptTrigger + ",a[data-inline-mention-interactive]",
            )))
      )
        badge = false;
      const hasLink = !literal && !inLink && (badge || node.matches(targets));
      if (web && node.matches("button,[role=button]") && !hasLink && !inLink)
        return null;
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
        // ChatGPT inserts decorative favicons inside its citation pills.
        // They are not message attachments and must not shift offsets.
        if (
          chatgpt &&
          name === "img" &&
          !node.alt?.trim() &&
          !node.getAttribute("aria-label")?.trim() &&
          node.closest("[data-chatgpt-copy-reference],[data-testid*=citation]")
        )
          return null;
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
        if (
          superscripts &&
          link.url &&
          node.matches("a[href]") &&
          /^\d{1,4}$/.test(link.label) &&
          !node.querySelector("pre,code")
        )
          superscripts.set(link.position, { node, link });
        tree.ref = links.push(link) - 1;
      }
      // Both sites may place a language label and copy toolbar inside the
      // <pre>. Keep the real code subtree, including literal whitespace.
      const lines =
        web &&
        name === "pre" &&
        all(node, "code").filter(
          (n) =>
            visible(n) &&
            !n.closest(excluded) &&
            (process || !n.closest(thought)),
        );
      // The chip is a single inline occurrence. A nested div used for
      // layout or a transient dialog must not create extra text or breaks.
      const atomic = hasLink && !!links[tree.ref].chipId;
      for (const child of atomic
        ? []
        : lines?.length === 1
          ? lines
          : node.childNodes) {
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
    if (superscripts?.size) doubaoSuperscripts(text, superscripts);
    for (const link of links) {
      const i = link.position;
      link.anchorText = text.slice(Math.max(0, i - 28), i + 44);
    }
    return { text, tree, links };
  }

  function bind(links, steps) {
    // A search within a thought has its own numbering. Copying its URL or
    // title into the answer would also leak it after a thought-free export.
    const groups = steps.filter(
      (s) =>
        s.kind === "search" &&
        s.provenance === "原页" &&
        !s.id?.startsWith("search-thought-") &&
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
        !(gemini && link.chipId) &&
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
    const turnState =
      chatgpt &&
      row.el.closest("[data-talvt-turn-state]")?.dataset.talvtTurnState;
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
      /^(stopped|cancelled)$/.test(turnState) ||
      shown("[data-testid=message_stopped],[data-testid=stop_response]")
    )
      return "stopped";
    if (
      row.el.dataset.status === "failed" ||
      /^(error|failed)$/.test(turnState) ||
      shown("[data-testid=message_error],[data-testid=message_failed]")
    )
      return "failed";
    if (web) {
      const streaming =
        "[data-is-streaming=true],[aria-busy=true],.result-streaming,.streaming,.generating";
      if (
        row.el.matches(streaming) ||
        all(row.el, streaming).some(
          (el) => visible(el) && !el.closest(excluded + ",pre,code"),
        )
      )
        return "generating";
      if (
        turnState === "complete" ||
        row.el.dataset.isStreaming === "false" ||
        shown(web.complete)
      )
        return "complete";
    }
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
      message.gaps.filter(
        (reason) =>
          !/^(?:第 \d+ 组|\d+ 处引文(?:来源未匹配|缺少部分链接)$)/.test(reason),
      ),
    );
    const unbound = links.filter((l) => l.kind === "citation" && !l.url).length;
    if (unbound) notes.add(unbound + " 处引文来源未匹配");
    if (web) {
      const partial = links.filter(
        (l) => l.chipId && l.url && savedSources(l) < expectedSources(l.label),
      ).length;
      if (partial) notes.add(partial + " 处引文缺少部分链接");
    }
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
                .filter((r) => r.url)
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
              (step.results.length === step.expectedResults &&
              step.results.some((r) => !r.url)
                ? "，部分资料没有网页链接"
                : "，请展开核对"),
          );
      }
      if (step.results.some((r) => !r.url))
        notes.add(prefix + "有资料缺少可用链接");
      if (
        step.id?.startsWith("search-thought-") &&
        step.results.some((r) => !r.title)
      )
        notes.add(prefix + "有资料缺少标题");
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
      const panels = deepseek || web ? new Map() : doubaoPanels(el);
      const nested =
        allow && !deepseek && !web ? thoughtSearchPanels(el) : null;
      if (deepseek) dsProcess(el, allow, skip, gaps, add);
      if (web) webProcess(el, allow, skip, gaps, add);
      for (const panel of panels.keys()) skip.add(panel);
      let box = 0;
      for (const node of deepseek || web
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
            const search = nested?.get(part);
            if (search) {
              add(search.step, part, search.key);
              skip.add(search.trigger);
            }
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
            gaps.add(missingThought);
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
      else if (
        web &&
        !steps.some((s) => s.id.startsWith("thought-web-detail-")) &&
        thoughtDisclosure(el)
      )
        gaps.add(missingThought);
      else if (
        !steps.some((s) => s.kind === "thought") &&
        !gaps.has(missingThought)
      )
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
    if (web && role === "user") nodes = blocks(web.question);
    if (chatgpt && role === "assistant")
      nodes = blocks(
        "[data-chatgpt-assistant-response][data-final-response] [data-response-body]",
      );
    if (!nodes.length && chatgpt && role === "assistant")
      nodes = blocks("[data-final-response]:not([data-final-response=false])");
    if (!nodes.length && (!web || role === "assistant")) nodes = blocks(body);
    if (!nodes.length && chatgpt)
      nodes = blocks("[data-message-author-role=" + role + "]");
    if (!nodes.length && gemini && role === "assistant")
      nodes = blocks(".markdown,.response-content");
    if (!nodes.length && !deepseek && !web)
      nodes = blocks("[class*=message-content]");
    // A DeepSeek reasoning-only assistant has no answer yet. Do not use the
    // whole message as its body or controls and process notes could leak in.
    if (!nodes.length && ((!deepseek && !gemini) || role === "user"))
      nodes = [el];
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

  function sameWebCard(a, b) {
    if ((a.displayRank ?? null) !== (b.displayRank ?? null)) return false;
    if (a.sourceId && b.sourceId && a.sourceId !== b.sourceId) return false;
    if (a.url && b.url) return a.url === b.url;
    return !!a.sourceId && a.sourceId === b.sourceId;
  }
  function searchMerge(prev, now) {
    const queries =
      now.queries.length >= prev.queries.length ? now.queries : prev.queries;
    // Both sites show one popover at a time. Its local index restarts at one
    // on every opening, so keep first-seen order across scans of this reply.
    const ordered = gemini || (chatgpt && prev.id === "search-web");
    const results = [...(ordered ? prev.results : now.results)];
    for (const item of ordered ? now.results : prev.results) {
      const current = results.find((r) =>
        ordered
          ? sameWebCard(r, item)
          : r.displayRank === item.displayRank &&
            (r.url === item.url ||
              (r.sourceId && r.sourceId === item.sourceId)),
      );
      if (current) {
        const i = results.indexOf(current);
        const fallback = ordered ? current : item;
        results[i] = { ...(ordered ? item : current) };
        for (const field of [
          "url",
          "snippet",
          "site",
          "date",
          "sourceId",
          "title",
        ])
          if (!results[i][field] && fallback[field])
            results[i][field] = fallback[field];
      } else results.push(item);
    }
    if (ordered)
      results.forEach((r, i) => {
        results[i] = { ...r, observedOrder: i + 1 };
      });
    else
      results.sort(
        (a, b) => (a.displayRank ?? Infinity) - (b.displayRank ?? Infinity),
      );
    const cards =
      !web &&
      (prev.expectedResults != null || now.expectedResults != null) &&
      !prev.id?.startsWith("search-browse-")
        ? rankedResults(results, null)
        : results;
    const changed =
      queries.length > prev.queries.length ||
      cards.length > prev.results.length ||
      cards.filter((r) => r.url).length >
        prev.results.filter((r) => r.url).length;
    return {
      ...prev,
      ...now,
      // Collapsing a tool invocation can leave only the source cards or
      // aggregate footer. Preserve its earlier visible search status.
      ...((deepseek || web) && !now.text && prev.text && { text: prev.text }),
      ...(web && prev.title === "检索与来源" && { title: prev.title }),
      results: cards,
      queries,
      expectedQueries: now.expectedQueries ?? prev.expectedQueries,
      expectedResults: now.expectedResults ?? prev.expectedResults,
      ...(changed && { supplementedAt: now.observedAt }),
    };
  }
  // DeepSeek reflows the spaces between streamed spans when it renders
  // Markdown again. Compare the visible character sequence for this one
  // slot only. Keep the full original tree and offsets from the winning read.
  const thoughtSequence = (step) =>
    deepseek && step.id.startsWith("thought-deepseek-detail-")
      ? step.text.replace(/\s+/gu, "")
      : step.text;
  function mergeThought(previous, step) {
    if (step.text === step.title && previous.text !== previous.title)
      return previous;
    const before = thoughtSequence(previous);
    const now = thoughtSequence(step);
    if (
      before.startsWith(now) &&
      (before.length > now.length ||
        previous.links?.length > step.links?.length)
    )
      return previous;
    return step;
  }
  function compatible(a, b) {
    // Remounting a process list or rotating a status can put an unrelated
    // step at a previous DOM position. Combine streaming prefixes only.
    if (a.kind === "thought" && (gemini || a.id.includes("-detail-"))) {
      const before = thoughtSequence(a);
      const now = thoughtSequence(b);
      return before.startsWith(now) || now.startsWith(before);
    }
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
  // The same Gemini chip can reveal different cards as the user browses
  // it. Only combine URLs directly observed at this exact occurrence.
  // A result elsewhere in the answer is never sufficient to bind a chip.
  function mergeGeminiChip(before, link, cards) {
    const current = link.url
      ? link
      : {
          ...before,
          ...link,
          title: before.title,
          url: before.url,
          match: before.match,
        };
    if (current.match !== "direct") return current;
    if (!link.url && !before.targets?.length) return current;
    const targets = new Map();
    for (const marker of link.url ? [before, link] : [before]) {
      for (const item of marker.targets?.length ? marker.targets : [marker]) {
        const card = cards.get(item.url);
        if (!card) return current;
        targets.set(item.url, {
          url: item.url,
          title: item.title || card.title,
        });
      }
    }
    if (targets.size < 2) return current;
    const list = [...targets.values()];
    return { ...current, ...list[0], targets: list };
  }
  // The current ChatGPT anchor always represents the first source in the
  // recorded prose. Preserve the actual carousel order, even when pages
  // were visited in reverse or more than once.
  function mergeChatgptChip(before, link) {
    if (!before.targets?.length) return link;
    const pages = new Map();
    for (const marker of [before, link]) {
      for (const item of marker.targets?.length ? marker.targets : [marker]) {
        const observedOrder = item.observedOrder || 1;
        pages.set(observedOrder, {
          url: item.url,
          title: item.title || "",
          observedOrder,
        });
      }
    }
    const seen = new Set();
    const targets = [...pages.values()]
      .sort((a, b) => a.observedOrder - b.observedOrder)
      .filter((t) => !seen.has(t.url) && seen.add(t.url));
    return targets.length > 1 ? { ...link, targets } : link;
  }
  function orderChatgptCards(message) {
    // Preserve ranked search results and ordinary source rows in place.
    // Only carousel cards get the order of their first inline occurrence.
    const order = new Map();
    for (const link of message.links) {
      if (!link.chipId) continue;
      for (const item of link.targets?.length ? link.targets : [link])
        if (!order.has(item.url)) order.set(item.url, order.size);
    }
    if (order.size < 2) return;
    const index = message.steps.findIndex(
      (s) => s.id === "search-web" && s.provenance === "原页",
    );
    if (index < 0) return;
    const step = message.steps[index];
    const related = (r) => r.displayRank == null && order.has(r.url);
    const sorted = step.results
      .filter(related)
      .sort((a, b) => order.get(a.url) - order.get(b.url));
    if (sorted.length < 2) return;
    let at = 0;
    message.steps[index] = {
      ...step,
      results: step.results.map((r, i) =>
        related(r) ? { ...sorted[at++], observedOrder: i + 1 } : r,
      ),
    };
  }
  // Removing just the rendered chip labels gives stable prose offsets even
  // when a second, identically named marker is inserted before the first.
  // The node id alone cannot prove identity if the answer text was rewritten.
  function chipIndex(message) {
    const chips = new Map(),
      counts = new Map();
    let text = "",
      start = 0;
    for (const link of message.links) {
      if (link.kind !== "citation") continue;
      counts.set(link.label, (counts.get(link.label) || 0) + 1);
      if (
        !link.chipId ||
        !link.label ||
        link.position < start ||
        !message.text.startsWith(link.label, link.position)
      )
        continue;
      text += message.text.slice(start, link.position);
      chips.set(link.chipId, { link, offset: text.length });
      start = link.position + link.label.length;
    }
    return { chips, counts, text: text + message.text.slice(start) };
  }
  function merge(old, current) {
    if (!old || old.role !== current.role) return current;
    if (
      web &&
      ["id", "turnId", "version"].some(
        (key) =>
          old[key] != null && current[key] != null && old[key] !== current[key],
      )
    )
      return current;
    const steps = [...old.steps];
    for (const step of current.steps) {
      if (gemini && step.kind === "thought") {
        const same = steps.findIndex(
          (s) => s.kind === "thought" && s.text === step.text,
        );
        // Animated summaries can move between slots. A matching expanded
        // paragraph can also add formatting or links to the same words.
        if (same >= 0) {
          if (step.id.startsWith("thought-web-summary-")) continue;
          if (
            steps[same].id.startsWith("thought-web-summary-") &&
            !steps.some((s) => s.id === step.id)
          ) {
            const { observedAt, order } = steps[same];
            steps[same] = { ...step, observedAt, order };
            continue;
          }
        }
      }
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
          : mergeThought(previous, step);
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
    } else if (web || old.text === current.text) {
      const samePrefix = current.text.startsWith(old.text);
      const prev = web && chipIndex(old);
      const now = web && chipIndex(current);
      const sameProse = web && now.text.startsWith(prev.text);
      // A tooltip may have disappeared by the next checkpoint. Preserve it
      // only for the same version, unchanged text prefix and occurrence.
      const cards =
        gemini &&
        new Map(
          steps
            .filter((s) => s.kind === "search" && s.id === "search-web")
            .flatMap((s) => s.results)
            .filter((r) => r.url && r.observedOrder && r.displayRank == null)
            .map((r) => [r.url, r]),
        );
      message.links = message.links.map((l, i) => {
        const prior = web && l.chipId && prev.chips.get(l.chipId);
        const stable =
          prior &&
          sameProse &&
          prior.offset === now.chips.get(l.chipId)?.offset;
        const before = stable ? prior.link : old.links[i];
        if (chatgpt && (l.chipId || before?.chipId))
          return stable && before.url === l.url
            ? mergeChatgptChip(before, l)
            : l;
        if (chatgpt && old.text !== current.text) return l;
        if (!stable) {
          if (
            !samePrefix ||
            !before ||
            before.position !== l.position ||
            JSON.stringify(before.path) !== JSON.stringify(l.path)
          )
            return l;
          // A uniquely named, unchanged occurrence can survive a DOM
          // remount. Never transfer a result to another live chip or to
          // ambiguous names after a remount.
          if (
            gemini &&
            (l.chipId || before.chipId) &&
            l.chipId !== before.chipId &&
            (!l.chipId ||
              l.url ||
              prior ||
              now.chips.has(before.chipId) ||
              prev.counts.get(l.label) !== 1 ||
              now.counts.get(l.label) !== 1)
          )
            return l;
        }
        if (
          (gemini || !l.url) &&
          l.kind === "citation" &&
          before?.kind === l.kind &&
          before.match === "direct" &&
          (before.label === l.label ||
            (stable &&
              before.label.replace(chipCount, "").trim() &&
              before.label.replace(chipCount, "").trim() ===
                l.label.replace(chipCount, "").trim())) &&
          JSON.stringify(before.sourceIds) === JSON.stringify(l.sourceIds)
        )
          return gemini ? mergeGeminiChip(before, l, cards) : before;
        return l;
      });
    }
    if (chatgpt) orderChatgptCards(message);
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
          ) && reason === missingThought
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
    searchDisclosures,
    beginSearchDisclosure,
    endSearchDisclosure,
    thoughtDisclosure,
    thoughtSearchDisclosures,
    geminiChipState,
    chatgptChipState,
  });
})();
