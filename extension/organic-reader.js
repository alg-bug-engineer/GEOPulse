// Local reader. Never put organic records in the batch snapshot collection.
window.organicReader = (() => {
  const allowed = new Set(
    "p br hr h1 h2 h3 h4 h5 h6 strong b em i s del ul ol li pre code blockquote table thead tbody tr th td sup sub mark div span".split(
      " ",
    ),
  );
  const states = {
    generating: "生成中",
    complete: "已完成",
    stopped: "用户中止",
    failed: "生成失败",
    interrupted: "采集中断",
    unknown: "完成未确认",
  };
  const state = (m) => states[m.status] || states.unknown;
  const time = (t) =>
    Number.isFinite(t)
      ? new Date(t).toLocaleString("zh-CN", { hour12: false })
      : "";
  function add(parent, tag, value = "", style = "") {
    const el = document.createElement(tag);
    if (style) el.className = style;
    if (value !== "") el.textContent = value;
    parent.append(el);
    return el;
  }
  function button(parent, label, click, style) {
    const b = add(parent, "button", label, style);
    b.type = "button";
    b.onclick = click;
    return b;
  }
  function fold(parent, title, style) {
    const box = add(parent, "details", "", style);
    add(box, "summary", title);
    return box;
  }
  function jump(el) {
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "center" });
  }
  function external(parent, url, label = url) {
    if (!url) return;
    const a = add(parent, "a", label);
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    // Chrome can truncate an accessible link name at 512 characters.
    // Let readers inspect and select the real destination without following
    // it, including late text directives on very long source URLs.
    if (label === url && a.href.length > 500) {
      a.textContent = "打开 " + a.origin + " ↗";
      const box = fold(
        parent,
        "查看完整地址（" + a.href.length + " 字符）",
        "org-address",
      );
      const value = add(box, "code");
      for (const part of a.href.match(/.{1,400}/gu)) add(value, "span", part);
    }
  }
  // Records created before multi-site capture belonged to Doubao. Never
  // derive a destination from the active tab or use a record-supplied host.
  function siteOf(record) {
    if (record.site == null) return organicSites.doubao;
    return (
      organicSites.all.find((s) => s.id === record.site) || {
        id: "unknown",
        name: "未知站点",
      }
    );
  }
  function original(record) {
    const site = siteOf(record);
    if (!site.permanent || typeof record.path !== "string") return "";
    const path = record.path.replace(/\/$/, "");
    return site.permanent.test(path) ? site.origin + path : "";
  }
  // Keep URL credentials out of all views, including link labels, code blocks
  // and plain text. Equal-length masking preserves UTF-16 offsets.
  function mask(value) {
    const redact = (_, key, secret) => key + "*".repeat(secret.length);
    return value
      .replace(
        /(https?:\/\/)([^\s\/?#@]+)@/gi,
        (match, key, secret) => redact(match, key, secret) + "@",
      )
      .replace(
        /([?&](?:amp;)?([\w.-]+)=)([^&#\s"<>]+)/gi,
        (original, prefix, key, secret) =>
          collectorPrivateParam(key)
            ? redact(original, prefix, secret)
            : original,
      );
  }
  function project(record, selected, thought) {
    // Select by message ID, never by query text. Do not export the index,
    // transport metadata, or any field belonging to an excluded step.
    const {
      id,
      title,
      mode,
      savedAt,
      startedAt,
      endedAt,
      path,
      aliases,
      segments,
      gaps = [],
    } = record;
    const messages = record.messages
      .filter(
        (m) =>
          !selected || m.role === "user" || selected.get(m.turnId) === m.id,
      )
      .map((m) => ({
        ...m,
        steps: (m.steps || []).filter((s) =>
          organicSites.thoughtOnly(s) ? thought : s.kind === "search",
        ),
      }));
    return JSON.parse(
      JSON.stringify(
        {
          schemaVersion: 1,
          site: siteOf(record).id,
          platform: siteOf(record).name,
          id,
          title,
          mode,
          savedAt,
          startedAt,
          endedAt,
          path,
          aliases,
          segments,
          gaps,
          thought: thought && record.thought,
          messages,
        },
        (key, value) => {
          if (typeof value !== "string") return value;
          return key === "url" || key === "safeUrl"
            ? cleanEvidenceUrl(value)
            : mask(value);
        },
      ),
    );
  }
  function coverage(s) {
    const results = s.results || [];
    const n = s.expectedResults;
    const ranks = results.filter((r) => r.url).map((r) => r.displayRank);
    const actual =
      n != null && results.every((r) => Number.isInteger(r.displayRank))
        ? new Set(ranks.filter((i) => i > 0 && i <= n)).size
        : results.length;
    function count(label, seen, expected) {
      if (expected == null) return label + " " + seen + "（总数未知）";
      return (
        label +
        " " +
        seen +
        "/" +
        expected +
        (seen < expected
          ? "，缺 " + (expected - seen)
          : seen > expected
            ? "，数量不符"
            : "")
      );
    }
    if (s.title === "引用来源" && !s.queries?.length)
      return count("资料", actual, n);
    return [
      count("检索词", s.queries?.length || 0, s.expectedQueries),
      count("资料", actual, n),
    ].join(" · ");
  }
  const targets = (l) => (l.targets?.length ? l.targets : [l]);
  const role = (l) =>
    l.kind === "citation" ? "引用" : l.kind === "result" ? "资料卡" : "链接";
  const rank = (r) =>
    r.displayRank != null
      ? "原页 " + r.displayRank
      : r.explicitStreamRank != null
        ? "流内排名 " + r.explicitStreamRank
        : r.observedOrder != null
          ? "观察顺序 " + r.observedOrder
          : "";
  const stepTitle = (s) =>
    [
      s.kind === "thought" || s.title === "引用来源"
        ? s.title || "页面展示的思考"
        : s.id?.startsWith("search-browse-")
          ? "浏览网页"
          : "搜索",
      s.provenance,
      s.kind === "thought" &&
        s.text &&
        s.text !== s.title &&
        [...s.text.replace(/[\s\u200b\uFEFF]/gu, "")].length + " 字符",
      time(s.observedAt),
      s.supplementedAt && "展开后补记 " + time(s.supplementedAt),
    ]
      .filter(Boolean)
      .join(" · ");

  // Keep each callout distinct even when two occurrences share a URL.
  function body(parent, message) {
    const links = message.links || [];
    const prose = add(parent, "div", "", "prose");
    const marks = new Map();
    let reveal;
    function marker(host, i, text) {
      const l = links[i];
      const b = button(
        host,
        text || l.label || "[" + (i + 1) + "]",
        () => reveal(i),
        l.kind === "citation" ? "ref" : "org-link",
      );
      b.title = "定位" + role(l) + " · " + (l.title || l.url || "来源未匹配");
      if (!marks.has(i)) marks.set(i, []);
      marks.get(i).push(b);
    }
    function render(host, node) {
      if (typeof node === "string") {
        // Some accessibility readers truncate a long, uninterrupted text
        // node. Keep the original string and offsets in storage and exports.
        if (message.kind === "thought" && node.length > 500) {
          for (const part of node.match(/.{1,400}/gsu)) add(host, "span", part);
        } else host.append(node);
        return;
      }
      if (!node) return;
      const tag = allowed.has(node.tag) ? node.tag : "span";
      const container =
        tag === "table" ? add(host, "div", "", "tableScroll") : host;
      const el = add(container, tag);
      if (tag === "code" && node.lang) el.dataset.lang = node.lang;
      if (Number.isInteger(node.ref) && links[node.ref]) {
        // A link can wrap styled text. It is always a local jump, never a
        // clickable external destination until its URL has been displayed.
        const raw = (n) =>
          typeof n === "string" ? n : (n.children || []).map(raw).join("");
        marker(el, node.ref, raw(node));
      } else for (const child of node.children || []) render(el, child);
    }
    if (message.tree?.children?.length) render(prose, message.tree);
    else {
      const text = message.text || "";
      let start = 0;
      for (const [i, l] of Array.from(links.entries())
        .filter(([, l]) => Number.isInteger(l.position))
        .sort((a, b) => a[1].position - b[1].position)) {
        const at = l.position;
        if (!Number.isInteger(at) || at < start || at > text.length) continue;
        prose.append(text.slice(start, at));
        marker(prose, i);
        start =
          l.label && text.startsWith(l.label, at) ? at + l.label.length : at;
      }
      prose.append(text.slice(start));
    }
    if (!links.length) return;
    const citations = links.filter((l) => l.kind === "citation").length;
    const box = fold(
      parent,
      "引用 " + citations + " 处 · 其他链接 " + (links.length - citations),
      "sources",
    );
    const rows = new Map(),
      locations = new Map();
    const groups = links.map((l, i) =>
      targets(l).map((t) => {
        const key = [l.kind, t.url || "?" + i].join(" ");
        if (!rows.has(key)) {
          const row = add(box, "div");
          rows.set(key, row);
          row.tabIndex = -1;
          add(
            row,
            "strong",
            role(l) + " · " + (t.title || l.title || l.label || "未命名"),
          );
          if (t.url) external(row, t.url);
          else add(row, "p", "来源未匹配");
          locations.set(key, add(row, "div", "", "controls"));
        }
        const nav = locations.get(key);
        for (const point of marks.get(i) || []) {
          const back = button(
            nav,
            "返回原文 " + (nav.childElementCount + 1),
            () => jump(point),
            "quiet",
          );
          back.title = [
            l.label,
            l.anchorText,
            l.position != null ? "位置 " + l.position : "",
          ]
            .filter(Boolean)
            .join(" · ");
        }
        return rows.get(key);
      }),
    );
    reveal = (i) => {
      box.open = true;
      for (const row of rows.values())
        row.classList.toggle("org-target", groups[i].includes(row));
      jump(groups[i][0]);
    };
  }

  function process(parent, m, thought) {
    const steps = m.steps || [];
    if (
      !steps.some((s) => s.kind === "thought") &&
      !m.gaps?.some((g) => g.includes("思考"))
    )
      add(parent, "p", thought ? "未观察到页面展示的思考" : "未保存思考内容");
    for (const s of steps) {
      const box = fold(parent, stepTitle(s), "org-step");
      if (s.kind === "thought") {
        body(box, s);
      } else {
        add(box.querySelector("summary"), "small", coverage(s));
        if (s.title && s.title !== "引用来源") add(box, "strong", s.title);
        if (s.summary || s.text) add(box, "p", s.summary || s.text);
        for (const q of s.queries || []) add(box, "div", "搜索 · " + q);
        // A long conversation can have thousands of results. Materialize
        // cards when the reader expands a group, without issuing requests.
        box.ontoggle = () => {
          if (!box.open) return;
          box.ontoggle = null;
          const list = add(box, "div");
          list.setAttribute("role", "list");
          for (const r of s.results || []) {
            const card = add(list, "div", "", "evidence");
            card.setAttribute("role", "listitem");
            add(
              card,
              "strong",
              [rank(r), r.title || r.site].filter(Boolean).join(" · "),
            );
            if (r.site || r.date)
              add(card, "p", [r.site, r.date].filter(Boolean).join(" · "));
            if (r.url) external(card, r.url);
            else
              add(card, "small", "原页未提供可用的网页链接", "sourceWarning");
            if (r.snippet) add(card, "p", r.snippet);
          }
        };
        if (
          s.expectedResults > (s.results?.length || 0) ||
          s.expectedQueries > (s.queries?.length || 0)
        )
          add(
            box,
            "p",
            "记录期间可在原页展开资料，补记已显示的内容。",
            "sourceWarning",
          );
      }
      for (const text of s.gaps || []) add(box, "p", text, "sourceWarning");
    }
  }

  function markdownFile(r) {
    const escape = (s) => markdown(String(s || ""), []);
    // A generated sentinel prevents conversion of footnote-like strings
    // that were already present in the original question or code.
    const token = crypto.randomUUID();
    const footnote = new RegExp(token + "(\\d+);", "g");
    const lines = [
      "# " + r.platform + "随聊",
      time(r.savedAt),
      original(r),
      ...r.gaps.map(escape),
    ];
    let ref = 0;
    function writeBody(m) {
      const notes = [],
        visible = new Set();
      function mark(n) {
        if (typeof n === "string") return n;
        const node = { ...n, children: (n.children || []).map(mark) };
        const link = m.links?.[n.ref];
        if (!link) return node;
        visible.add(n.ref);
        const key = "[^" + ++ref + "]";
        const values = targets(link).map((t) =>
          [role(link), escape(t.title || link.title), t.url || "来源未匹配"]
            .filter(Boolean)
            .join(" · "),
        );
        notes.push(key + ": " + values.join(" / "));
        // The shared Markdown writer escapes text; substitute footnotes
        // only for the indices belonging to this message.
        if (!node.children.length) node.children.push(link.label || "");
        node.children.push({ tag: "sup", children: [token + ref + ";"] });
        return node;
      }
      lines.push(
        m.tree?.children?.length
          ? markdown(mark(m.tree), []).replace(footnote, "[^$1]")
          : escape(m.text),
      );
      lines.push(...notes);
      for (const [i, l] of (m.links || []).entries()) {
        if (!visible.has(i))
          for (const t of targets(l))
            lines.push(
              [role(l), escape(l.label), escape(t.title), t.url || "来源未匹配"]
                .filter(Boolean)
                .join(" · "),
            );
      }
    }
    for (const m of r.messages) {
      lines.push(
        "## " +
          (m.role === "user"
            ? "提问"
            : "回答 · 版本 " + m.version + " · " + state(m)) +
          " · " +
          time(m.at),
      );
      for (const s of m.steps) {
        lines.push(
          "<details><summary>" +
            stepTitle(s)
              .replaceAll("&", "&amp;")
              .replaceAll("<", "&lt;")
              .replaceAll(">", "&gt;") +
            "</summary>",
        );
        if (s.kind === "thought") writeBody(s);
        else {
          lines.push(coverage(s), escape(s.title), escape(s.summary || s.text));
          for (const q of s.queries || []) lines.push("检索词 · " + escape(q));
          for (const result of s.results || [])
            lines.push(
              [
                rank(result),
                escape(result.title),
                escape(result.site),
                escape(result.date),
                result.url,
              ]
                .filter(Boolean)
                .join(" · "),
              escape(result.snippet),
            );
        }
        lines.push(...(s.gaps || []).map(escape), "</details>");
      }
      writeBody(m);
      for (const gap of m.gaps || []) lines.push("缺口 · " + escape(gap));
    }
    return lines.filter(Boolean).join("\n\n");
  }

  function workbook(r) {
    const cols = ["会话", "轮次", "版本", "消息", "步骤", "出现", "轮次编号"];
    const turns = new Map();
    function sheet(name, headers) {
      return {
        name,
        headers: [...cols, ...headers, "平台", "分段"],
        fieldCount: headers.length,
        rows: [],
      };
    }
    const answers = sheet("问答明细", [
      "问题",
      "回答",
      "状态",
      "提问观察时间",
      "回答观察时间",
      "缺口",
      "原对话",
      "问题编号",
      "问题接续消息",
    ]);
    const links = sheet("引用与链接", [
      "所属消息",
      "类型",
      "网页标注",
      "标题",
      "网址",
      "字符偏移",
      "原文片段",
    ]);
    const search = sheet("搜索记录", [
      "来源",
      "类型",
      "检索词",
      "标题",
      "网址",
      "摘要",
      "原页序号",
      "流内排名",
      "观察顺序",
      "站点",
      "日期",
    ]);
    const steps = sheet("过程", [
      "步骤类型",
      "来源",
      "观察时间",
      "标题",
      "内容",
      "覆盖情况",
      "缺口",
      "补记时间",
    ]);
    const questions = new Map(
      r.messages.filter((m) => m.role === "user").map((m) => [m.turnId, m]),
    );
    const answered = new Set(
      r.messages.filter((m) => m.role === "assistant").map((m) => m.turnId),
    );
    function split(value) {
      if (typeof value !== "string") return [value];
      const out = [];
      let start = 0,
        breaks = 0;
      for (let i = 0; i < value.length; i++) {
        if (i - start >= 32000 || (value[i] === "\n" && breaks >= 250)) {
          if (/[\udc00-\udfff]/.test(value[i])) i--;
          out.push(value.slice(start, i));
          start = i;
          breaks = 0;
        }
        if (value[i] === "\n") breaks++;
      }
      out.push(value.slice(start));
      return out;
    }
    for (const m of r.messages) {
      const user = m.role === "user";
      const question = questions.get(m.turnId);
      if (!turns.has(m.turnId)) turns.set(m.turnId, turns.size + 1);
      function row(target, step, occurrence, fields) {
        // Query rows have fewer values than result rows in the same sheet.
        // Keep the platform and segment columns aligned for both kinds.
        const cells = Array.from({ length: target.fieldCount }, (_, i) =>
          split(fields[i]),
        );
        const count = Math.max(...cells.map((c) => c.length));
        for (let n = 0; n < count; n++)
          target.rows.push([
            r.id,
            turns.get(m.turnId),
            m.version,
            m.id,
            step,
            occurrence,
            m.turnId,
            ...cells.map((c) => c[n] ?? ""),
            r.platform,
            n + 1 + "/" + count,
          ]);
      }
      if (!user || !answered.has(m.turnId))
        row(answers, "", "", [
          question?.text,
          user ? "" : m.text,
          user ? "未记录回答" : state(m),
          time(question?.at),
          user ? "" : time(m.at),
          [
            ...new Set([
              ...r.gaps,
              ...(question?.gaps || []),
              ...(m.gaps || []),
            ]),
          ].join("\n"),
          original(r),
          question?.id,
          question?.parentId,
        ]);
      function sources(msg, step = "") {
        for (const [i, l] of (msg.links || []).entries()) {
          for (const t of targets(l))
            row(links, step, i + 1, [
              step ? "思考" : user ? "提问" : "回答",
              role(l),
              l.label,
              t.title || l.title,
              t.url,
              l.position,
              l.anchorText,
            ]);
        }
      }
      sources(m);
      for (const s of m.steps) {
        const isSearch = s.kind === "search";
        row(steps, s.id, "", [
          isSearch ? "搜索" : "思考",
          s.provenance,
          time(s.observedAt),
          s.title,
          s.summary || s.text,
          isSearch ? coverage(s) : "",
          s.gaps?.join("\n"),
          time(s.supplementedAt),
        ]);
        if (!isSearch) sources(s, s.id);
        for (const [i, q] of (s.queries || []).entries())
          row(search, s.id, i + 1, [s.provenance, "检索词", q]);
        for (const [i, item] of (s.results || []).entries())
          row(search, s.id, i + 1, [
            s.provenance,
            "搜索结果",
            "",
            item.title,
            item.url,
            item.snippet,
            item.displayRank,
            item.explicitStreamRank,
            item.observedOrder,
            item.site,
            item.date,
          ]);
      }
    }
    return collectorWorkbook([answers, links, search, steps]);
  }
  function exportControls(host, r, selected) {
    const box = fold(host, "导出本段随聊", "org-export");
    const format = add(box, "select");
    format.setAttribute("aria-label", "导出版本范围");
    format.add(new Option("每轮当前选中版本", "selected"));
    format.add(new Option("全部版本", "all"));
    const label = add(box, "label");
    const thought = add(label, "input");
    thought.type = "checkbox";
    label.append(" 包含可见思考及相关链接");
    label.hidden = !r.messages.some((m) =>
      m.steps.some(organicSites.thoughtOnly),
    );
    add(box, "p", "文件可能含私人对话与来源网址，请妥善保管。");
    const actions = add(box, "div", "", "controls");
    const output = add(box, "p");
    output.role = "status";
    for (const [name, ext] of [
      ["JSON", "json"],
      ["Markdown", "md"],
      ["Excel", "xlsx"],
    ]) {
      button(actions, name, async () => {
        for (const b of actions.children) b.disabled = true;
        output.textContent = "正在生成文件…";
        try {
          const data = project(
            r,
            format.value === "selected" ? selected : null,
            thought.checked,
          );
          const blob =
            ext === "xlsx"
              ? await workbook(data)
              : ext === "md"
                ? new Blob([markdownFile(data)], { type: "text/markdown" })
                : new Blob([JSON.stringify(data, null, 2)], {
                    type: "application/json",
                  });
          if (!box.isConnected) return;
          const a = document.createElement("a");
          a.download = r.site + "-" + r.savedAt + "." + ext;
          a.href = URL.createObjectURL(blob);
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 30000);
          output.textContent = "已生成 " + name + "，请查看浏览器下载。";
        } catch (e) {
          output.textContent = "导出失败 · " + e.message;
        } finally {
          for (const b of actions.children) b.disabled = false;
        }
      });
    }
  }

  function conversation(host, r) {
    const turns = new Map(),
      selected = new Map();
    for (const m of r.messages) {
      if (!turns.has(m.turnId)) turns.set(m.turnId, { versions: [] });
      if (m.role === "user") turns.get(m.turnId).question = m;
      else turns.get(m.turnId).versions.push(m);
    }
    const bar = add(host, "div", "", "row");
    add(bar, "h2", r.platform + " · " + turns.size + " 轮");
    const toggle = button(bar, "过程视图", () => {
      const enabled = toggle.getAttribute("aria-pressed") !== "true";
      toggle.setAttribute("aria-pressed", String(enabled));
      toggle.textContent = enabled ? "原貌阅读" : "过程视图";
      for (const box of host.querySelectorAll(".org-step")) box.open = enabled;
    });
    toggle.setAttribute("aria-pressed", "false");
    add(
      host,
      "p",
      (r.mode === "snapshot" ? "仅保留当时已加载的对话" : "从此处开始记录") +
        " · " +
        time(r.savedAt),
    );
    external(host, original(r), "在" + r.platform + "打开原对话 ↗");
    for (const note of r.gaps) {
      if (note !== "从开启后的新问题开始记录")
        add(host, "p", note, "sourceWarning");
    }
    exportControls(host, r, selected);
    const positions = new Map(r.messages.map((m) => [m.id, m.turnId]));
    const ids = Array.from(turns.keys());
    for (const [i, key] of ids.entries()) {
      const { question, versions } = turns.get(key);
      const user = add(host, "article", "", "user");
      const title = add(user, "div", "", "turnLine");
      add(title, "strong", "第 " + (i + 1) + " 轮");
      if (question) {
        add(title, "time", time(question.at));
        const parent = ids.indexOf(positions.get(question.parentId));
        if (parent >= 0) add(user, "p", "接续第 " + (parent + 1) + " 轮");
        body(user, question);
        for (const gap of question.gaps || [])
          add(user, "p", gap, "sourceWarning");
      } else add(user, "p", "未记录这一轮的提问");
      if (!versions.length) {
        add(host, "p", "尚未记录回答");
        continue;
      }
      versions.sort((a, b) => a.version - b.version);
      const article = add(host, "article");
      const head = add(article, "div", "", "turnLine");
      const info = add(head, "strong");
      const choose = add(head, "select");
      choose.setAttribute("aria-label", "第 " + (i + 1) + " 轮回答版本");
      for (const m of versions)
        choose.add(new Option("版本 " + m.version + " · " + state(m), m.id));
      choose.hidden = versions.length < 2;
      const area = add(article, "div");
      choose.onchange = () => {
        const m = versions[choose.selectedIndex];
        selected.set(key, m.id);
        info.textContent = r.platform + " · " + state(m);
        area.replaceChildren();
        add(area, "time", time(m.at));
        process(area, m, r.thought);
        if (toggle.getAttribute("aria-pressed") === "true")
          for (const box of area.querySelectorAll(".org-step")) box.open = true;
        body(area, m);
        for (const gap of m.gaps || []) add(area, "p", gap, "sourceWarning");
      };
      choose.selectedIndex = versions.length - 1;
      choose.onchange();
    }
  }
  async function request(op, options = {}) {
    const result = await chrome.runtime.sendMessage({
      type: "organic." + op,
      ...options,
    });
    if (!result?.ok)
      throw Error(result?.error || "无法读取本机随聊库，请重新打开侧栏");
    return result;
  }
  let list,
    reader,
    entries,
    pages,
    total,
    feedback,
    query,
    site,
    from,
    to,
    clear,
    update,
    usage;
  let current = "",
    offset = 0,
    requestNo = 0,
    searchTimer;
  let lastEstimate = 0;
  const limit = 15;
  function report(e) {
    feedback.textContent = e.message || "操作失败，请重试";
  }
  function localDate(input, next) {
    if (!input.value) return;
    const d = new Date(input.value + "T00:00:00");
    if (next) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  async function showUsage(force) {
    if (
      !navigator.storage?.estimate ||
      (!force && Date.now() - lastEstimate < 30000)
    )
      return;
    lastEstimate = Date.now();
    try {
      const estimate = await navigator.storage.estimate();
      if (!Number.isFinite(estimate.usage)) return;
      const mb = estimate.usage / (1024 * 1024);
      const high = estimate.quota > 0 && estimate.usage / estimate.quota >= 0.9;
      usage.classList.toggle("sourceWarning", high);
      usage.textContent =
        "扩展存储估算 " +
        (mb > 0 && mb < 0.1 ? "< 0.1" : mb.toFixed(1)) +
        " MB，含其他本地数据。" +
        (high ? "接近浏览器估算上限，请导出后清理旧记录。" : "");
    } catch {
      /* Browsers may disable storage estimates. */
    }
  }
  async function refresh(change = {}) {
    if (!list) return;
    if (current) {
      if (change.id && change.id !== current) return;
      if (change.deleted || change.erased) {
        const previous = current;
        back();
        if (change.erased) return open(previous);
      } else if (update) update.hidden = false;
      return;
    }
    const n = ++requestNo;
    try {
      const data = await request("list", {
        query: query.value.trim(),
        site: site.value,
        limit,
        offset,
        from: localDate(from),
        to: localDate(to, true),
      });
      if (n !== requestNo) return;
      if (offset && offset >= data.total) {
        offset = 0;
        return refresh();
      }
      feedback.textContent = "";
      entries.replaceChildren();
      pages.replaceChildren();
      total.textContent = "随聊库 · " + data.total;
      clear.disabled = !data.total;
      showUsage(change.deleted || change.erased);
      if (!data.total) {
        add(
          entries,
          "p",
          query.value || site.value || from.value || to.value
            ? "没有匹配的记录，请调整筛选条件。"
            : "尚无随聊记录。开始记录后，可在这里离线回看。",
        );
      }
      for (const item of data.items) {
        const row = button(entries, "", () => open(item.id), "org-entry");
        add(row, "strong", mask(item.title || "未命名对话"));
        add(
          row,
          "small",
          [
            siteOf(item).name,
            item.mode === "snapshot" ? "已加载对话" : "随聊",
            time(item.savedAt),
            item.count + " 条消息",
          ].join(" · "),
        );
      }
      if (data.total > limit) {
        button(pages, "上一页", () => {
          offset -= limit;
          refresh();
        }).disabled = offset === 0;
        add(
          pages,
          "small",
          1 + offset / limit + " / " + Math.ceil(data.total / limit),
        );
        button(pages, "下一页", () => {
          offset += limit;
          refresh();
        }).disabled = offset + limit >= data.total;
      }
    } catch (e) {
      if (n === requestNo) report(e);
    }
  }
  function back() {
    current = "";
    update = null;
    reader.replaceChildren();
    reader.hidden = true;
    list.hidden = false;
    return refresh();
  }
  async function remove(action, id) {
    const prompts = {
      clear:
        "关闭所有站点的自动记录并清空本机随聊库？筛选范围之外的记录也会删除，此操作不可恢复。",
      delete: "结束本段记录并删除全部版本、引用与过程？此操作不可恢复。",
      eraseThought:
        "结束本段记录并删除所有版本中已保存的思考内容和相关链接？此操作不可恢复。",
    };
    if (!confirm(prompts[action])) return;
    try {
      await request(action, { id });
      if (!id || current === id) {
        if (action === "eraseThought") return open(id);
        return back();
      }
    } catch (e) {
      report(e);
    }
  }
  async function open(id) {
    current = id;
    const n = ++requestNo;
    list.hidden = true;
    entries.replaceChildren();
    reader.hidden = false;
    reader.replaceChildren();
    feedback.textContent = "";
    const bar = add(reader, "div", "", "row");
    button(bar, "← 随聊库", back, "quiet");
    update = button(bar, "载入最新记录", () => open(id), "quiet");
    update.hidden = true;
    try {
      const { record } = await request("get", { id });
      if (n !== requestNo) return;
      const r = project(record, null, true);
      button(
        bar,
        "大屏阅读 ↗",
        () =>
          chrome.tabs
            .create({
              url:
                chrome.runtime.getURL("sidepanel.html") +
                "#organic=" +
                encodeURIComponent(id),
            })
            .catch(report),
        "quiet",
      );
      conversation(reader, r);
      const controls = add(reader, "div", "", "controls");
      if (r.messages.some((m) => m.steps.some(organicSites.thoughtOnly)))
        button(
          controls,
          "删除已存思考",
          () => remove("eraseThought", id),
          "quiet org-danger",
        );
      button(
        controls,
        "删除整段随聊",
        () => remove("delete", id),
        "quiet org-danger",
      );
      bar.scrollIntoView({ block: "start" });
    } catch (e) {
      if (n === requestNo) report(e);
    }
  }
  function init(root) {
    if (list) return refresh();
    root.classList.add("organic-reader");
    feedback = add(root, "p", "", "org-danger");
    feedback.role = "alert";
    list = add(root, "div");
    const head = add(list, "div", "", "row");
    total = add(head, "h2", "随聊库");
    clear = button(
      head,
      "清空随聊库",
      () => remove("clear"),
      "quiet org-danger",
    );
    clear.disabled = true;
    const find = add(list, "div", "", "org-search");
    query = add(find, "input", "", "org-filter");
    query.type = "search";
    query.maxLength = 500;
    query.placeholder = "搜索提问、回答或来源";
    query.title = "搜索提问、回答、检索词或域名";
    query.setAttribute("aria-label", query.title);
    site = add(find, "select", "", "org-filter");
    site.setAttribute("aria-label", "按随聊站点筛选");
    site.add(new Option("全部站点", ""));
    for (const source of organicSites.all)
      site.add(new Option(source.name, source.id));
    const dates = fold(list, "按保存日期筛选");
    const filters = add(dates, "div", "", "controls");
    function date(label) {
      const parent = add(filters, "label", label + " ");
      const input = add(parent, "input", "", "org-filter");
      input.type = "date";
      return input;
    }
    from = date("从");
    to = date("至");
    entries = add(list, "div");
    pages = add(list, "div", "", "row");
    usage = add(list, "p");
    reader = add(root, "div");
    reader.hidden = true;
    query.oninput =
      site.onchange =
      from.onchange =
      to.onchange =
        () => {
          clearTimeout(searchTimer);
          offset = 0;
          searchTimer = setTimeout(() => {
            if (!current) refresh();
          }, 200);
        };
    chrome.runtime.onMessage.addListener((m) => {
      if (m?.type === "organic.changed") refresh(m);
    });
    return refresh();
  }
  return { init, refresh, open };
})();
