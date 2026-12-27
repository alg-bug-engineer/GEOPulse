// Read a single rendered Doubao row. No events, requests or changes to the page.
// Keep this independent of the patrol's paired-row and disclosure machinery.
(() => {
  const rowSelector =
    "[data-testid=send_message],[data-testid=receive_message]";
  const body = "[data-testid=message_text_content],.markdown-body,.markdown";
  const thought =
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
  function rows() {
    return all(document, rowSelector)
      .filter(
        (el) =>
          !el.parentElement?.closest(rowSelector) &&
          !el.closest(excluded + ",pre,code," + thought) &&
          visible(el),
      )
      .map((el) => ({
        el,
        role: el.dataset.testid === "send_message" ? "user" : "assistant",
        key: safeId(el.dataset.messageId || el.dataset.msgId),
      }));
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
  const fromProcess = (row, el) => owner(row, el) && !el.closest(body);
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
      const badge =
        node.matches(badges) ||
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
      (s) => s.kind === "search" && s.provenance === "原页",
    );
    const collection = groups.flatMap((g) => g.results);
    return links.map((link) => {
      if (link.kind !== "citation") return link;
      if (link.url && link.match === "direct") {
        const choices = collection.filter((r) => r.url === link.url);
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
      } else if (groups.length === 1 && /^\[?\d{1,4}\]?$/.test(link.label)) {
        const byRank = collection.filter(
          (r) =>
            r.displayRank === Number(link.label.replace(/\D/g, "")) && r.url,
        );
        if (byRank.length === 1) matches.push(byRank[0]);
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
      shown("[data-testid=message_action_copy]")
    )
      return "complete";
    return "generating";
  }

  function finalize(message) {
    const links = bind(message.links, message.steps);
    const notes = new Set(message.gaps);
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
          step.results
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
      for (const panel of all(el, panelSelector)) {
        if (!fromProcess(el, panel)) continue;
        const value = panelHeader(panel, el);
        if (value) {
          skip.add(panel);
          panels.set(panel, value);
        }
      }
      panelIds(panels);
      let box = 0;
      for (const node of all(el, panelSelector + "," + thought)) {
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
    let nodes = blocks(body);
    if (!nodes.length) nodes = blocks("[class*=message-content]");
    const bodyData = content(nodes.length ? nodes : [el], skip, gaps);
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
  window.organicEvidence = Object.freeze({ rows, read, merge });
})();
