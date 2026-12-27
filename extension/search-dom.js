// Only expand the current reply's own search details. A framework can replace
// a control while animating, so remember the step on the turn, not the button.
const cnSearchSteps = new WeakMap();

function collectCnSearch(platform, turn, clean, canClick, report, labels) {
  if (!turn?.isConnected) return null;
  const excluded = [
    "pre,code,nav,aside,form,dialog,[role=dialog],[role=navigation],[role=menu]",
    "[hidden],[aria-hidden=true],[inert],[contenteditable=true]",
    ".markdown,.markdown-body,.hyc-content-md,[data-testid=message_text_content]",
    ".agent-dialogue-references__item,[data-testid*=suggest]",
  ].join(",");
  const owner = "[data-testid=receive_message],[data-conv-speaker]";
  function visible(el) {
    return (
      el.closest(owner) === turn &&
      !el.closest(excluded) &&
      // Timeline groups can sit at opacity 0 until the next paint, which
      // Chrome may defer in an inactive tab. Require layout and visibility.
      el.checkVisibility({
        visibilityProperty: true,
        opacityProperty: platform !== "腾讯元宝",
      }) &&
      el.getClientRects().length > 0
    );
  }
  function find(parent, selector) {
    return [...parent.querySelectorAll(selector)].filter(visible);
  }
  function pending() {
    const steps = cnSearchSteps.get(turn);
    return (
      canClick === true &&
      !!steps &&
      [...steps.values()].some((until) => performance.now() < until)
    );
  }
  function expand(el, step, useEnter = false, group = null) {
    if (
      canClick !== true ||
      !(el instanceof HTMLElement) ||
      !visible(el) ||
      el.getAttribute("aria-expanded") === "true" ||
      el.closest(
        "a,[role=link],[aria-disabled=true],:disabled,[data-url],[data-copy-href]",
      ) ||
      el.querySelector("a[href],input,textarea,select,[role=link]")
    )
      return false;
    let steps = cnSearchSteps.get(turn);
    if (!steps) cnSearchSteps.set(turn, (steps = new Map()));
    // Stop waiting for unresponsive disclosures and return partial data.
    if (steps.has(step)) return performance.now() < steps.get(step);
    steps.set(step, performance.now() + 3000);
    if (useEnter) {
      // Activate only the collapsed keyboard-accessible disclosure. Keep
      // this event off the input and out of bubbling shortcut handlers.
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          bubbles: false,
          cancelable: true,
        }),
      );
    } else if (group) {
      // Some accessible timeline headings handle the press, others the
      // click. Never toggle an already opened disclosure a second time.
      const press = el.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: 1,
        }),
      );
      if (el.isConnected)
        el.dispatchEvent(
          new MouseEvent("mouseup", {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
        );
      if (
        press &&
        el.isConnected &&
        group.contains(el) &&
        group.getAttribute("aria-expanded") === "false"
      )
        el.click();
    } else el.click();
    if (step.startsWith("group-"))
      report?.(
        useEnter
          ? "正在通过分组按钮展开搜索摘要"
          : step.endsWith("-retry")
            ? "正在重新展开搜索分组"
            : "正在展开搜索分组",
      );
    return true;
  }
  function readUrl(raw) {
    if (!/^https?:\/\//i.test(raw)) return;
    return clean(raw);
  }
  const queries = [];
  const summaries = [];
  const results = [];
  let expected = null;
  let waiting = false;
  let complete = false;
  let kind;

  if (platform === "豆包" && turn.matches("[data-testid=receive_message]")) {
    const labels = find(
      turn,
      "div.flex.flex-col.gap-2.w-full > div.cursor-pointer.select-none > div.overflow-hidden",
    )
      .map((el) => ({
        control: el.parentElement,
        match: el.innerText
          .trim()
          .match(
            /^搜索\s*(\d{1,4})\s*个关键词\s*[，,]\s*参考\s*(\d{1,4})\s*篇资料$/,
          ),
      }))
      .filter(({ match }) => match);
    if (labels.length !== 1) return null;
    const { control, match } = labels[0];
    const panel = control.parentElement;
    const queryCount = Number(match[1]);
    expected = Number(match[2]);
    kind = "参考资料";
    const terms = find(panel, ".mb-8.text-sm.text-dbx-neutral-400");
    for (const node of terms) {
      for (const [, term] of node.innerText.matchAll(/“([^“”]+)”/gu)) {
        if (term.trim()) queries.push(term.trim());
      }
    }
    const anchors = find(panel, "a[href]");
    for (const node of anchors) {
      const item = node.innerText
        .trim()
        .match(/^(\d{1,4})\s*[.．]\s*([\s\S]+)$/);
      if (!item) continue;
      const rank = Number(item[1]);
      if (rank < 1 || rank > expected) continue;
      const url = readUrl(node.href);
      if (url) results.push({ title: item[2].trim(), url, snippet: "", rank });
    }
    results.sort((a, b) => a.rank - b.rank);
    complete =
      queries.length === queryCount &&
      results.length === expected &&
      results.every((r, i) => r.rank === i + 1);
    if (!complete && !terms.length && !anchors.length)
      waiting = expand(control, "references");
  } else if (
    platform === "腾讯元宝" &&
    turn.matches("[data-conv-speaker=ai]") &&
    turn.dataset.convId
  ) {
    kind = "引用来源";
    const counts = new Set();
    for (const el of find(turn, '[data-toolbar-type="citation"]')) {
      for (const text of [
        el.getAttribute("aria-label"),
        el.title,
        el.innerText,
      ]) {
        const match = text
          ?.trim()
          .match(
            /^(?:共|已)?(?:引用|参考)(?:了|来源|资料|文献)?\s*[（(：:]?\s*([1-9]\d{0,3})\s*(?:篇|条|个|份)?(?:来源|资料|文献|网页)?[）)]?(?:作为参考)?$/,
          );
        if (match) counts.add(Number(match[1]));
      }
    }
    if (counts.size === 1) expected = [...counts][0];
    // The references drawer is a portal. It can hold other answers' cards
    // simultaneously and is opened separately by the managed job.
    const row = ".agent-dialogue-references__item[dt-cid]";
    const cards = document.querySelectorAll(
      row + " .hyc-common-markdown__ref_card[data-url]",
    );
    let rank = 0;
    for (const card of cards) {
      if (card.closest(row).getAttribute("dt-cid") !== turn.dataset.convId)
        continue;
      rank++;
      const url = readUrl(card.dataset.url);
      if (!url) continue;
      results.push({
        title: card.querySelector("h4")?.textContent.trim() || "",
        url,
        snippet: card.querySelector("p")?.textContent.trim() || "",
        rank,
      });
    }

    const headers = find(
      turn,
      ".hyc-component-deep-search-agent__think__header .hyc-component-deep-search-agent__think__header__title span",
    ).filter((el) => el.innerText.trim() === "已处理");
    const groups = find(
      turn,
      '[role=button][class*="agent-process-timeline_groupHeader"]',
    );
    const children = [
      ...turn.querySelectorAll(
        '[role=button][class*="agent-process-timeline_childHead"]',
      ),
    ].filter(
      (el) =>
        el.closest(owner) === turn &&
        !el.closest(excluded) &&
        (visible(el) ||
          el
            .closest('[class*="agent-process-timeline_groupBody"]')
            ?.parentElement?.querySelector(
              ':scope > [role=button][class*="agent-process-timeline_groupHeader"][aria-expanded=true]',
            )),
    );
    // "已搜索…" describes a search action. It is not the original query.
    for (const node of children) {
      const label = (node.innerText || node.textContent)
        .trim()
        .replace(/\s+/g, " ");
      if (
        /^已搜索\s*\S/.test(label) &&
        !/^已搜索\s*\d+\s*(?:次资料|个网页|个页面)$/.test(label)
      )
        summaries.push(label);
    }
    if (
      headers.length === 1 &&
      !turn.querySelector(".hyc-component-deep-search-agent__think--expand") &&
      !groups.length &&
      !children.length
    )
      waiting = expand(headers[0], "process");
    let searchCount = 0;
    for (const [i, group] of groups.entries()) {
      const match = group.innerText
        .trim()
        .replace(/\s+/g, "")
        .match(/^(?:已思考\d+次[，,、·]?)?(?:已)?搜索(\d+)次资料$/);
      if (!match || !Number(match[1])) continue;
      searchCount += Number(match[1]);
      if (groups.length === 1 && labels?.length === searchCount) continue;
      if (
        group.querySelector(
          "a[href],input,textarea,select,[role=link],button,[role=button],[contenteditable],[data-url],[data-copy-href]",
        )
      )
        continue;
      if (!waiting && group.getAttribute("aria-expanded") === "false") {
        const title = group.querySelector(
          ':scope > span[class*="agent-process-timeline_groupTitle"]',
        );
        const key = "group-" + i;
        const steps = cnSearchSteps.get(turn);
        // A newly mounted timeline can reset the first expansion. Only
        // retry its own still-collapsed heading after the next worker check.
        const retry =
          title &&
          steps?.has(key) &&
          performance.now() > steps.get(key) &&
          !group.parentElement.querySelector(
            '[class*="agent-process-timeline_childHead"]',
          );
        const target =
          title && title.innerText.trim() === group.innerText.trim()
            ? title
            : group;
        const accessible =
          group.matches(
            'div[role=button][tabindex="0"][class*="groupHeaderClickable"]',
          ) && !!group.querySelector(':scope > svg[class*="groupChevron"]');
        const useEnter = retry && accessible;
        waiting = expand(
          useEnter ? group : target,
          retry ? key + "-retry" : key,
          useEnter,
          accessible ? group : null,
        );
      }
    }
    // A label from the same conversation can fill an unmounted action only
    // if the rendered disclosure independently confirms the number of steps.
    if (searchCount && !summaries.length && labels?.length === searchCount) {
      summaries.push(...labels);
      waiting = false;
    }
    if (
      ((!groups.length && headers.length) || searchCount > summaries.length) &&
      pending()
    )
      waiting = true;
    if (
      !waiting &&
      !summaries.length &&
      !results.length &&
      !searchCount &&
      !counts.size
    )
      return null;
    complete =
      !waiting &&
      expected !== null &&
      results.length === expected &&
      rank === expected &&
      summaries.length >= searchCount;
    if (searchCount > summaries.length && !waiting)
      summaries.push(
        ...groups
          .map((g) => g.innerText.trim().replace(/\s+/g, " "))
          .filter((t) =>
            /^(?:已思考\s*\d+\s*次[，,、·]?\s*)?(?:已)?搜索\s*\d+\s*次资料$/.test(
              t,
            ),
          ),
      );
  } else return null;
  return {
    queries,
    summaries,
    results,
    expected,
    kind,
    complete,
    ...(!complete && (waiting || pending()) && { waiting: true }),
  };
}
