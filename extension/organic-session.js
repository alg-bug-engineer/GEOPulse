// Isolated world, supported chat origins only. No editor reads, navigation or requests.
// Only a completed answer's own verified source and opt-in thought
// disclosures may be activated. Never click a link, the composer or Send.
// A visible user echo AND a user-initiated send are required for a live turn.
(() => {
  const site = organicSites.fromURL(location.href);
  if (!site || window.organicSession) return;
  const deepseek = site.id === "deepseek";
  const chatgpt = site.id === "chatgpt";
  const gemini = site.id === "gemini";
  const evidence = window.organicEvidence;
  const rowSelector = evidence.rowSelector;
  const uuid = () => crypto.randomUUID();
  const path = () => site.path(location.pathname);
  const permanent = site.permanent;
  const runtime = (type, data) =>
    chrome.runtime.sendMessage({
      type: "organic." + type,
      site: site.id,
      ...data,
    });
  const visible = (el) =>
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    el.getClientRects().length;
  const problem = (code, error) => ({ ok: false, code, error });
  const showing = (selector) =>
    [...document.querySelectorAll(selector)].some(visible);
  function blocked() {
    if (
      chatgpt &&
      new URLSearchParams(location.search).get("temporary-chat") === "true"
    )
      return problem("private", "临时聊天不记录，请切换到普通对话。");
    if (
      showing(
        "input[autocomplete=one-time-code],#challenge-stage,[data-testid=captcha],#challenge-running",
      )
    )
      return problem(
        "verify",
        "请先在" + site.name + "网页完成验证，完成后会自动重连。",
      );
    if (
      showing("[data-testid=to_login_button],input[type=password]") ||
      (deepseek &&
        (/^\/(?:sign_in|login|sign_up)(?:\/|$)/.test(location.pathname) ||
          showing('[data-testid=login-button],a[href^="/sign_in"]')))
    )
      return problem(
        "login",
        "请在" + site.name + "网页登录，登录后会自动连接。",
      );
    if (
      !path() ||
      (site.id === "doubao" &&
        location.pathname === "/" &&
        !document.querySelector(composer))
    )
      return problem("route", "请打开" + site.name + "普通对话或新建对话。");
    if (
      site.id !== "doubao" &&
      !active &&
      !document.querySelector(composer) &&
      !document.querySelector(rowSelector)
    )
      return problem("loading", "正在等待 " + site.name + " 对话加载。");
    if (window.organicPatrolBusy?.())
      return problem(
        "patrol",
        "此标签页正在执行采集任务，随聊不会记录任务内容。",
      );
    return null;
  }
  let active,
    failure,
    sealing = Promise.resolve(),
    revision = 0;
  let preferences = { enabled: false, thought: false };
  window.organicSession = Object.freeze({ isBusy: () => !!active });
  function reportFailure(code, error) {
    failure = problem(code, error);
    if (chrome.runtime?.id) runtime("changed").catch(() => {});
  }
  function configure(next) {
    if (!next) return;
    revision++;
    if (
      preferences.enabled !== next.enabled ||
      preferences.thought !== next.thought
    ) {
      if (active?.automatic) active.discard();
      failure = null;
    }
    preferences = next;
  }
  async function readPreferences() {
    const before = revision;
    const result = await runtime("preferences");
    if (!result?.ok) throw Error("无法读取自动记录设置");
    if (before === revision) configure(result.preferences);
    return result;
  }
  function boot(retries = 2) {
    readPreferences().catch(() => {
      if (chrome.runtime?.id && retries)
        setTimeout(() => boot(retries - 1), 600);
    });
  }
  const composer = {
    deepseek:
      '#chat-input,textarea[placeholder*="DeepSeek" i],[data-testid=chat-input]',
    doubao:
      "[data-testid=chat_input_input],.tiptap.ProseMirror[contenteditable=true],.guidance-input-content .ProseMirror[contenteditable=true],[data-testid=chat_input] textarea,[data-testid=chat_input_container] textarea",
    chatgpt:
      "#prompt-textarea,main form .ProseMirror[contenteditable=true][role=textbox],[data-type=unified-composer] .ProseMirror[contenteditable=true]",
    gemini:
      "rich-textarea .ql-editor[contenteditable=true],rich-textarea [role=textbox][contenteditable=true]",
  }[site.id];
  const sendButton =
    "[data-testid=chat_input_send_button],#flow-end-msg-send[data-chat-action=send],[data-testid=message_edit_confirm],button[type=submit][data-action=send],[data-testid=suggest_message_item]";
  // DeepSeek's chat editor is actually named "search". Its file button
  // sits beside Send. Never inspect the value of a draft to distinguish them.
  function dsSend(event, el) {
    if (
      el.closest(
        "nav,aside,[role=search],[role=dialog],.ds-markdown,pre,code,[disabled],[aria-disabled=true],.ds-button--disabled",
      )
    )
      return false;
    if (
      event.type === "click" &&
      el.closest("[data-testid=message_edit_confirm]")
    )
      return true;
    const button = el.closest(
      "button,[role=button],#chat-send-button,[data-testid=chat-send-button]",
    );
    const editor =
      event.type === "keydown"
        ? el.closest(composer)
        : [...document.querySelectorAll(composer)].find((input) => {
            const box =
              input.closest("form,.composer,[data-testid=chat-composer]") ||
              input.parentElement?.parentElement;
            return (
              button &&
              visible(input) &&
              box?.contains(button) &&
              (!box.matches("body,main,[role=main]") ||
                button.matches(
                  "#chat-send-button,[data-testid=chat-send-button]",
                ))
            );
          });
    if (
      !editor ||
      !visible(editor) ||
      editor.closest("nav,aside,[role=search],[role=dialog]")
    )
      return false;
    const hint = editor.getAttribute("placeholder") || "";
    if (/搜索|查找|评论|反馈|history|search|feedback/i.test(hint)) return false;
    if (
      !editor.matches("#chat-input,[data-testid=chat-input]") &&
      !/发送消息|发消息|提问|message|ask/i.test(hint)
    )
      return false;
    if (event.type === "keydown") return true;
    return (
      !!button &&
      (button.matches("#chat-send-button,[data-testid=chat-send-button]") ||
        /^(发送(?:消息)?|send(?: message)?)$/i.test(
          (
            button.getAttribute("aria-label") ||
            button.title ||
            button.textContent
          ).trim(),
        ) ||
        [...button.querySelectorAll("svg path[d]")].some((n) =>
          /^M8\.3125 0\.(?:980206|981587)C8\.66/.test(
            n.getAttribute("d").trim().replace(/\s+/g, " "),
          ),
        ))
    );
  }
  // The two DOM-only sites have no batch adapter or request observer. Match
  // an actual composer and a trusted gesture, never a draft or page-wide Enter.
  function webSend(event, el) {
    const outside =
      "nav,aside,[role=search],[role=dialog],dialog,pre,code,[disabled],[aria-disabled=true],user-query,model-response,[data-turn],[data-talvt-turn-state]";
    if (el.closest(outside)) return false;
    if (event.type === "keydown") {
      const editor = el.closest(composer);
      return !!editor && visible(editor);
    }
    const button = el.closest("button,[role=button]");
    if (!button || !visible(button)) return false;
    const label = (
      button.getAttribute("aria-label") ||
      button.title ||
      ""
    ).trim();
    const sends =
      /^(发送(?:消息|提示|提示词)?|提交(?:提示|提示词)?|send(?: message| prompt)?|submit(?: prompt)?)$/i.test(
        label,
      );
    if (
      !sends &&
      !button.matches(
        chatgpt
          ? "[data-testid=send-button],#composer-submit-button:not([data-testid=stop-button])"
          : ".send-button:not(.stop),[data-test-id=send-button]",
      )
    )
      return false;
    if (label && !sends && /停止|取消|stop|cancel/i.test(label)) return false;
    const editors = [...document.querySelectorAll(composer)].filter((e) => {
      if (!visible(e) || e.closest(outside)) return false;
      const region = e.closest(
        "form,input-area-v2,input-area,[data-type=unified-composer]",
      );
      return region ? region.contains(button) : !button.closest("form");
    });
    return editors.length === 1;
  }
  function isSend(event) {
    const el = event.target;
    if (
      event.type === "keydown" &&
      (event.key !== "Enter" ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229)
    )
      return false;
    if (!site.stream) return webSend(event, el);
    if (deepseek) return dsSend(event, el);
    if (event.type === "keydown") return !!el.closest(composer);
    if (el.closest("[disabled],[aria-disabled=true]")) return false;
    if (el.closest(sendButton)) return true;
    const button = el.closest("button,[role=button]");
    return (
      !!button &&
      !!button.closest(
        "[data-testid=chat_input_container],.guidance-input-content,.chat-input,.chat-input-area,.chat-input-container,form:has([data-testid=chat_input_input])",
      ) &&
      /^(?:发送(?:消息)?|send(?: message)?)$/i.test(
        (
          button.getAttribute("aria-label") ||
          button.title ||
          button.textContent
        ).trim(),
      )
    );
  }
  // Capture the gesture before the page can echo the question or navigate.
  // Merely opening/scrolling a chat allocates neither an observer nor a record.
  function gesture(event) {
    if (
      !event.isTrusted ||
      !(event.target instanceof Element) ||
      !chrome.runtime?.id ||
      (event.type === "keydown" && event.key !== "Enter")
    )
      return;
    if ((deepseek || !site.stream) && event.type === "click")
      evidence.onAction(event);
    if (!active && !preferences.enabled) return;
    const send = isSend(event);
    if (active) active.onAction(event, send);
    if (active || !send || !preferences.enabled || blocked()) return;
    const session = (active = create({
      path: path(),
      mode: "live",
      automatic: true,
      thought: preferences.thought,
    }));
    failure = null;
    session.start().catch(() => session.end("页面结构变化，请核对最后一轮"));
    session.onAction(event, true);
  }

  // React uses bubbling events for the citation hover. Neither dispatch a
  // click on the anchor (which would navigate) nor move the real pointer.
  function hoverChatGPT(chip, enter) {
    const rect = chip.getBoundingClientRect();
    const init = {
      view: window,
      bubbles: true,
      relatedTarget: enter ? null : document.body,
      clientX: enter ? rect.left + rect.width / 2 : rect.right + 4,
      clientY: enter ? rect.top + rect.height / 2 : rect.top - 4,
      pointerType: "mouse",
      isPrimary: true,
    };
    chip.dispatchEvent(
      new PointerEvent(enter ? "pointerover" : "pointerout", init),
    );
    chip.dispatchEvent(new MouseEvent(enter ? "mouseover" : "mouseout", init));
    if (enter) {
      chip.dispatchEvent(new PointerEvent("pointermove", init));
      chip.dispatchEvent(new MouseEvent("mousemove", init));
      return;
    }
    // Some popovers wait for the pointer to leave the corridor between
    // the trigger and the card. An out event alone leaves the next card
    // blocked. Finish the gesture on the page background, never a control.
    const leave = { ...init, bubbles: false };
    chip.dispatchEvent(new PointerEvent("pointerleave", leave));
    chip.dispatchEvent(new MouseEvent("mouseleave", leave));
    if (chip.getAttribute("aria-expanded") === "true") {
      const away = {
        ...init,
        relatedTarget: null,
        clientX: rect.left > innerWidth / 2 ? 0 : innerWidth - 1,
        clientY: rect.top > innerHeight / 2 ? 0 : innerHeight - 1,
      };
      document.body.dispatchEvent(new PointerEvent("pointermove", away));
      document.body.dispatchEvent(new MouseEvent("mousemove", away));
    }
  }
  // A carousel only renders the current page. Wait for both its counter and
  // its link to settle before sampling, then go back to the opening page.
  function stepChatGPT(job, state, now, capture) {
    if (
      !state.ready ||
      !state.dialog ||
      !state.url ||
      (job.wanted && state.index !== job.wanted)
    )
      return "wait";
    const key = state.index + " " + state.url;
    if (job.seen !== key) {
      job.seen = key;
      job.stable = now;
      return "wait";
    }
    if (now - job.stable < 90) return "wait";
    if (job.total && job.total !== state.total) return "stop";
    job.total = state.total;
    job.initial ??= state.index;
    job.visited.add(state.index);
    if (!capture(job.owner) || job.taken || !state.dialog.isConnected)
      return "stop";
    // Walk to the end, back to the beginning, then to the initial page
    // if the user previously looked at another source in this citation.
    if (state.index === state.total) job.back = true;
    const done = job.visited.size === state.total;
    if (done && state.index === job.initial) return "done";
    const prev = done ? state.index > job.initial : job.back;
    const next = state.index + (prev ? -1 : 1);
    if (next < 1 || next > state.total) return "stop";
    const name = prev
      ? /^(上一个来源|上一来源|Previous source)$/i
      : /^(下一个来源|下一来源|Next source)$/i;
    const buttons = [
      ...state.dialog.querySelectorAll("button[aria-label]"),
    ].filter(
      (b) =>
        name.test(b.getAttribute("aria-label").trim()) &&
        b.closest("[role=dialog]") === state.dialog &&
        visible(b) &&
        !b.matches(":disabled,[aria-disabled=true],[form],[formaction]") &&
        !b.closest(
          "a,form,nav,[contenteditable=true],[inert],[aria-hidden=true]",
        ),
    );
    if (
      buttons.length !== 1 ||
      job.chip.getAttribute("aria-controls") !== state.dialog.id
    )
      return "stop";
    job.wanted = next;
    job.started = now;
    buttons[0].click();
    return "wait";
  }
  // A single queue per live recording. Only a visible, recorded answer
  // can supply a disclosure. An idle page never receives hover events.
  function webSources(signal, allowed, capture) {
    const queue = new Map();
    const attempts = new WeakMap();
    const toggle = "button[aria-haspopup=dialog][aria-expanded]";
    const selector = chatgpt
      ? 'a[data-testid="chatgpt-citation"][aria-haspopup=dialog][href]'
      : "source-inline-chip";
    const inspect = chatgpt
      ? evidence.chatgptChipState
      : evidence.geminiChipState;
    const completed = (state) => !chatgpt && state.saved >= state.expected;
    let timer, current;
    function schedule(delay) {
      if (!timer && !signal.aborted && queue.size)
        timer = setTimeout(advance, delay);
    }
    function enqueue(owner, entry) {
      if (
        entry.message.status !== "complete" ||
        !entry.message.links.some((link) => link.kind === "citation")
      )
        return;
      for (const chip of owner.querySelectorAll(selector)) {
        if (queue.has(chip) || (attempts.get(chip) || 0) >= 2) continue;
        const state = inspect(chip, entry.message);
        if (!state || state.expanded || completed(state)) continue;
        queue.set(chip, { owner, chip, entry, since: Date.now() });
      }
      schedule(220);
    }
    function userOwns(chip) {
      return chip.matches(":hover,:focus-within");
    }
    function hover(job, enter) {
      const { chip, button } = job;
      if (chatgpt) return hoverChatGPT(chip, enter);
      if (!chip.contains(button)) return;
      const wrapper = button.closest(".source-inline-chip-container");
      const targets = [chip];
      if (wrapper && chip.contains(wrapper)) targets.push(wrapper);
      targets.push(button);
      // Some versions listen for a bubbling mouseover on the container.
      // Only try that path if the first hover produced no disclosure.
      if (job.over)
        button.dispatchEvent(
          new MouseEvent(enter ? "mouseover" : "mouseout", {
            view: window,
            bubbles: true,
            relatedTarget: document.body,
          }),
        );
      for (const el of enter ? targets : targets.reverse()) {
        if (enter && button.getAttribute("aria-expanded") === "true") break;
        el.dispatchEvent(
          new MouseEvent(enter ? "mouseenter" : "mouseleave", {
            view: window,
            relatedTarget: document.body,
          }),
        );
      }
    }
    function release() {
      const job = current;
      current = null;
      if (
        job &&
        job.chip.isConnected &&
        !job.taken &&
        !userOwns(job.chip) &&
        !job.dialog?.matches(":hover,:focus-within")
      )
        hover(job, false);
    }
    // If the user enters the popup while it is open, it is theirs to close.
    for (const type of ["pointerover", "pointerdown", "focusin"])
      document.addEventListener(
        type,
        (event) => {
          if (
            current &&
            event.isTrusted &&
            (current.chip.contains(event.target) ||
              current.dialog?.contains(event.target))
          )
            current.taken = true;
        },
        { signal, capture: true },
      );
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      queue.clear();
      release();
    });
    function advance() {
      timer = null;
      const job = current || queue.values().next().value;
      if (!job || signal.aborted) return;
      const { owner, chip, entry } = job;
      const now = Date.now();
      const valid =
        chip.isConnected && owner.contains(chip) && allowed(owner, entry);
      const state = valid && inspect(chip, entry.message);
      if (current && state?.dialog) {
        job.dialog = state.dialog;
        if (userOwns(state.dialog) || userOwns(chip)) job.taken = true;
      }
      if (!state || job.taken || now - job.since > 60000) {
        queue.delete(chip);
        release();
        schedule(100);
        return;
      }
      if (!current) {
        const button = chatgpt ? chip : chip.querySelector(toggle);
        if (
          completed(state) ||
          state.expanded ||
          !button ||
          button.disabled ||
          button.closest("form,[inert],[role=dialog]") ||
          (!chatgpt && button.closest("a")) ||
          button.getAttribute("aria-expanded") !== "false"
        ) {
          queue.delete(chip);
          schedule(50);
          return;
        }
        // Do not displace a card that the user has open in any turn.
        if (
          userOwns(chip) ||
          document.querySelector(
            chatgpt
              ? selector + "[aria-expanded=true]"
              : "source-inline-chip button[aria-haspopup=dialog][aria-expanded=true]",
          )
        ) {
          schedule(450);
          return;
        }
        attempts.set(chip, (attempts.get(chip) || 0) + 1);
        current = Object.assign(job, {
          button,
          started: now,
          seen: null,
          over: attempts.get(chip) === 2 && !job.opened,
          ...(chatgpt && {
            visited: new Set(),
            back: false,
            wanted: null,
            dialog: null,
          }),
        });
        hover(job, true);
        schedule(110);
        return;
      }
      if (state.expanded) job.opened = true;
      let complete = false;
      if (chatgpt) {
        const result = stepChatGPT(job, state, now, capture);
        complete = result !== "wait";
      } else {
        const urls = state.ready ? JSON.stringify(state.urls) : null;
        if (urls !== job.seen) {
          job.seen = urls;
          job.stable = now;
        }
        complete = urls && now - job.stable >= 250;
      }
      if (!complete && now - job.started < 1600) {
        schedule(100);
        return;
      }
      // Read before leave even if the dialog appears via a CSS transition.
      // The normal observer/merge path remains the sole writer.
      if (state.expanded && !chatgpt) capture(owner);
      queue.delete(chip);
      if (!complete && attempts.get(chip) < 2 && !signal.aborted)
        queue.set(chip, job);
      else attempts.set(chip, 2);
      release();
      schedule(250);
    }
    return {
      enqueue,
      get pending() {
        return queue.size;
      },
    };
  }

  // Doubao expands a list inside the answer. DeepSeek mounts a drawer
  // outside it. Both toggle from the SAME control. Never search the document
  // for a close icon, or read an existing drawer as this answer's evidence.
  function panelSources(signal, allowed, capture) {
    const queue = new Map();
    const attempted = new WeakMap();
    let current, timer;
    function nativeTrigger(trigger, owner) {
      if (
        !trigger.isConnected ||
        !owner.contains(trigger) ||
        !visible(trigger) ||
        trigger.closest(
          "a,form,[role=link],[role=dialog],[role=menu],button,[inert],[aria-disabled=true],[contenteditable=true],pre,code",
        )
      )
        return false;
      if (!deepseek)
        return trigger.matches(
          '[data-plugin-identifier*="search_query_result_block"] > .flex.flex-col.gap-2.w-full > div[data-copy-ignore].cursor-pointer',
        );
      const footer = trigger.parentElement;
      return (
        trigger.matches("span") &&
        footer.parentElement === owner &&
        footer.previousElementSibling?.matches(
          ".ds-assistant-message-main-content",
        ) &&
        footer.querySelector(".site_logo_back") &&
        !footer.querySelector(
          "a,button,[role=button],input,textarea,[contenteditable=true]",
        ) &&
        getComputedStyle(trigger).cursor === "pointer"
      );
    }
    function schedule(ms) {
      if (!timer && !signal.aborted && queue.size)
        timer = setTimeout(advance, ms);
    }
    function enqueue(owner, entry) {
      if (
        entry.message.status !== "complete" ||
        !entry.message.text ||
        !entry.message.steps.some(
          (s) => s.kind === "search" && s.provenance === "原页",
        ) ||
        !allowed(owner, entry)
      )
        return;
      if (!attempted.has(entry)) attempted.set(entry, new Set());
      for (const state of evidence.searchDisclosures(owner, entry.message)) {
        const {
          trigger,
          id,
          expanded,
          ready,
          expectedResults,
          expectedQueries,
        } = state;
        const key = [id, expectedResults, expectedQueries].join("/");
        const token = entry.message.id + "/" + key;
        if (
          expanded ||
          ready ||
          queue.has(token) ||
          attempted.get(entry).has(key) ||
          !nativeTrigger(trigger, owner)
        )
          continue;
        queue.set(token, {
          token,
          key,
          id,
          owner,
          entry,
          trigger,
          since: Date.now(),
        });
      }
      schedule(320);
    }
    function release(job) {
      if (current === job) {
        if (deepseek) evidence.endSearchDisclosure(job.trigger);
        current = null;
      }
      queue.delete(job.token);
      schedule(240);
    }
    // Stop manipulating a list when the reader takes over. A pointer that
    // happens to be stationary under an animating panel is not a gesture.
    function interact(event) {
      if (!event.isTrusted || !current) return;
      const { root, trigger } = current;
      if (
        trigger.contains(event.target) ||
        root?.contains(event.target) ||
        (deepseek && event.target.closest?.(".scrollable .ds-scroll-area")) ||
        (event.type === "keydown" && event.key === "Escape")
      )
        release(current);
    }
    for (const type of [
      "pointerdown",
      "focusin",
      "wheel",
      "touchstart",
      "keydown",
      "click",
    ])
      document.addEventListener(type, interact, {
        signal,
        capture: true,
        passive: true,
      });
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      queue.clear();
      if (current) release(current);
    });
    function advance() {
      timer = null;
      const job = current || queue.values().next().value;
      if (!job || signal.aborted) return;
      const { entry, owner, trigger } = job;
      const now = Date.now();
      if (
        !allowed(owner, entry) ||
        !nativeTrigger(trigger, owner) ||
        now - job.since > 60000
      )
        return release(job);
      const state = evidence
        .searchDisclosures(owner, entry.message)
        .find(
          (s) =>
            s.id === job.id &&
            s.trigger === trigger &&
            [s.id, s.expectedResults, s.expectedQueries].join("/") === job.key,
        );
      if (!state) return release(job);
      if (!current) {
        if (state.expanded || state.ready) return release(job);
        if (
          now - entry.textAt < 400 ||
          trigger.matches(":hover,:focus-within") ||
          showing("dialog[open],[aria-modal=true]")
        )
          return schedule(350);
        if (deepseek && !evidence.beginSearchDisclosure(trigger))
          return release(job);
        attempted.get(entry).add(job.key);
        current = job;
        job.started = now;
        job.root = state.root;
        trigger.click();
        schedule(120);
        return;
      }
      if (job.root && state.root !== job.root) return release(job);
      job.root = state.root;
      if (state.signature !== job.signature) {
        job.signature = state.signature;
        job.stable = now;
      }
      const opened = state.expanded && !!state.root;
      // App-only results can have a real rank and title but no web URL.
      // Give late anchors an extra interval without keeping the list open
      // until the full timeout for an address the page does not supply.
      const settled =
        opened &&
        (state.ready || state.listed) &&
        now - job.stable >= (state.ready ? 260 : 900);
      if (!settled && now - job.started < 3200) return schedule(140);
      // One last scan covers transitions that do not produce a DOM mutation.
      // Preserve incomplete lists as-is, including non-web results.
      if (
        opened &&
        capture(owner) &&
        current === job &&
        allowed(owner, entry) &&
        nativeTrigger(trigger, owner) &&
        !job.root.matches(":focus-within") &&
        evidence
          .searchDisclosures(owner, entry.message)
          .some(
            (s) => s.trigger === trigger && s.expanded && s.root === job.root,
          )
      )
        trigger.click();
      release(job);
    }
    return {
      enqueue,
      get pending() {
        return queue.size;
      },
    };
  }

  // Serialise by answer, not by the most recent send. A follow-up can arrive
  // while the previous answer's disclosures are still being populated.
  function thoughtPanels(signal, allowed, capture, sources) {
    const visited = new WeakSet();
    const queue = new Map();
    let job, timer;
    function next() {
      if (job || signal.aborted || !queue.size) return;
      job = queue.values().next().value;
      timer = setTimeout(advance, 260);
    }
    function finish() {
      clearTimeout(timer);
      if (signal.aborted) queue.clear();
      if (!job) return;
      const { owner, entry } = job;
      queue.delete(entry);
      job = null;
      if (!signal.aborted && allowed(owner, entry))
        sources.enqueue(owner, entry);
      next();
    }
    signal.addEventListener("abort", finish);
    function interact(event) {
      if (!job || !event.isTrusted) return;
      if (
        job.root.contains(event.target) ||
        (event.type === "keydown" && event.key === "Escape")
      )
        finish();
    }
    for (const type of [
      "pointerdown",
      "wheel",
      "touchstart",
      "keydown",
      "focusin",
      "click",
    ])
      document.addEventListener(type, interact, {
        signal,
        capture: true,
        passive: true,
      });
    // Doubao can put several separately collapsed search lists inside one
    // thought. Only restore panels we opened, from their original controls.
    function nested(current, now) {
      const { owner, entry, root } = current;
      const read = () =>
        evidence
          .thoughtSearchDisclosures(owner)
          .filter((s) => root.contains(s.root) && s.root.contains(s.trigger));
      const states = read();
      const active = current.list;
      if (!active) {
        const state = states.find(
          (s) =>
            !s.expanded &&
            !s.ready &&
            !current.tried.has(s.root) &&
            !s.trigger.matches(":focus-within,:hover"),
        );
        if (!state || now - current.started > 15000) return false;
        current.tried.add(state.root);
        current.list = {
          trigger: state.trigger,
          root: state.root,
          started: now,
        };
        state.trigger.click();
      } else {
        const same = (s) =>
          s.trigger === active.trigger && s.root === active.root;
        const state = states.find(same);
        if (!state) {
          finish();
          return true;
        }
        if (state.signature !== active.signature) {
          active.signature = state.signature;
          active.stable = now;
        }
        if (
          (state.ready && now - active.stable >= 300) ||
          now - active.started >= 3200
        ) {
          if (!capture(owner) || job !== current) return true;
          if (
            !allowed(owner, entry) ||
            root.matches(":focus-within") ||
            active.trigger.matches(":hover") ||
            !read().find(same)?.expanded
          ) {
            finish();
            return true;
          }
          current.list = null;
          active.trigger.click();
        }
      }
      if (job === current) timer = setTimeout(advance, 120);
      return true;
    }
    function advance() {
      if (!job || signal.aborted) return;
      const { owner, entry, trigger, root } = job;
      if (!allowed(owner, entry)) return finish();
      const state = evidence.thoughtDisclosure(owner);
      if (
        !state ||
        state.trigger !== trigger ||
        state.root !== root ||
        !trigger.isConnected ||
        !visible(trigger) ||
        trigger.closest(
          "a,form,[contenteditable=true],[role=dialog],[role=menu],[inert],nav,pre,code",
        ) ||
        trigger.matches(":focus-within") ||
        showing("dialog[open],[aria-modal=true]")
      )
        return finish();
      const now = Date.now();
      if (!job.started) {
        if ((state.expanded && !job.preserve) || now - job.since > 60000)
          return finish();
        if (
          sources.pending ||
          now - entry.textAt < 400 ||
          trigger.matches(":hover")
        ) {
          timer = setTimeout(advance, 250);
          return;
        }
        job.started = now;
        if (!job.preserve) trigger.click();
        else if (!state.expanded) return finish();
      } else {
        if (job.signature !== state.signature) {
          job.signature = state.signature;
          job.stable = now;
        }
        // Wait through animations and late paragraphs. A final scan also
        // covers CSS-only reveals without a mutation to the answer.
        if (
          job.list ||
          (state.ready && now - job.stable >= 480) ||
          now - job.started >= 4000
        ) {
          if (site.id === "doubao" && state.expanded && nested(job, now))
            return;
          if (
            state.expanded &&
            capture(owner) &&
            job &&
            !job.preserve &&
            allowed(owner, entry)
          ) {
            const last = evidence.thoughtDisclosure(owner);
            if (
              last?.trigger === trigger &&
              last.root === root &&
              last.expanded &&
              !trigger.matches(":hover,:focus-within") &&
              !root.matches(":focus-within")
            )
              trigger.click();
          }
          return finish();
        }
      }
      if (job) timer = setTimeout(advance, 120);
    }
    return {
      enqueue(owner, entry) {
        if (queue.has(entry)) return true;
        if (visited.has(entry) || !entry.message.text || !allowed(owner, entry))
          return false;
        const state = evidence.thoughtDisclosure(owner);
        if (!state) return false;
        visited.add(entry);
        if (
          state.expanded &&
          !deepseek &&
          (site.id !== "doubao" ||
            !evidence.thoughtSearchDisclosures(owner).some((s) => !s.expanded))
        )
          return false;
        queue.set(entry, {
          owner,
          entry,
          preserve: state.expanded,
          tried: new WeakSet(),
          trigger: state.trigger,
          root: state.root,
          since: Date.now(),
        });
        next();
        return true;
      },
      get pending() {
        return queue.size;
      },
    };
  }

  function create(grant) {
    const { thought, mode, automatic = false } = grant;
    let { id, epoch } = grant;
    let offset = 0;
    const live = mode === "live",
      marker = uuid(),
      abort = new AbortController();
    const { signal } = abort;
    const known = new WeakMap(),
      keys = new Map(),
      baseline = new WeakSet(),
      baselineKeys = new Set();
    const dirty = new Map(),
      streams = new Map(),
      gaps = new Set(),
      changed = new Set();
    const stableTimers = new Set();
    const cardTimers = new Map();
    const get = (r) => {
      const prior = known.get(r.el);
      // Virtualized lists may assign an old element to an unrelated message.
      if (
        prior &&
        (!r.key || !prior.key || prior.key === r.key) &&
        prior.message.role === r.role
      )
        return prior;
      return r.key && keys.get(r.role + ":" + r.key);
    };
    const wasThere = (r) =>
      baseline.has(r.el) || (r.key && baselineKeys.has(r.role + ":" + r.key));
    const ignore = (r) => {
      baseline.add(r.el);
      if (r.key) baselineKeys.add(r.role + ":" + r.key);
    };
    let index = grant.nextIndex || 0,
      seq = 0,
      currentPath = grant.path,
      pending = Promise.resolve();
    let scanTimer,
      saveTimer,
      watchdog,
      ticket,
      lastTurn,
      editing,
      stopping = false,
      discarded = false,
      failed;
    const observer = new MutationObserver(onChanges);
    // Preserve an already confirmed send across follow-ups in this session.
    // The row, path, answer version and preferences are rechecked per action.
    const confirmed = new WeakSet();
    const authorized = (entry) =>
      confirmed.has(entry) && !ticket?.regenerate && !editing;
    const allowed = (owner, entry) =>
      !stopping &&
      !!chrome.runtime?.id &&
      preferences.enabled &&
      !ticket?.left &&
      (!site.stream || authorized(entry)) &&
      path() === currentPath &&
      !blocked() &&
      entry.turn.answer === entry &&
      known.get(owner) === entry &&
      entry.message.status === "complete" &&
      evidence.rows().some((row) => row.el === owner && get(row) === entry);
    const capture = (owner) => {
      changed.add(owner);
      scan();
      return !signal.aborted;
    };
    const sources =
      automatic &&
      live &&
      (site.stream ? panelSources : webSources)(signal, allowed, capture);
    const thoughts =
      sources &&
      thought &&
      thoughtPanels(
        signal,
        (owner, entry) =>
          preferences.thought && authorized(entry) && allowed(owner, entry),
        capture,
        sources,
      );
    function completeDetails(owner, entry) {
      if (
        ticket?.answer === entry &&
        !ticket.left &&
        !ticket.regenerate &&
        !editing
      )
        confirmed.add(entry);
      if (sources && !(thoughts && thoughts.enqueue(owner, entry)))
        sources.enqueue(owner, entry);
    }
    const api = {
      get pendingThoughts() {
        return thoughts?.pending || 0;
      },
      get pendingSources() {
        return sources?.pending || 0;
      },
      get id() {
        return id;
      },
      get epoch() {
        return epoch;
      },
      automatic,
      start,
      freeze,
      check,
      discard,
      onAction,
      end,
      creatingChat,
    };
    // Buffer the DOM and stream immediately. Serialize claims after the prior
    // conversation's final write, without delaying capture of this first turn.
    if (automatic)
      pending = sealing
        .then(async () => {
          if (discarded) return;
          const res = await runtime("claim", { path: grant.path });
          if (!res?.ok)
            throw Object.assign(Error(res?.error || "未能开始自动记录"), {
              code: res?.code,
            });
          ({ id, epoch } = res.grant);
          offset = res.grant.nextIndex || 0;
          if (discarded || res.grant.thought !== thought) {
            discard();
            await runtime("sealed", { id, epoch, reason: "记录设置已更改" });
          }
        })
        .catch((error) => {
          if (!discarded && error.code !== "disabled")
            reportFailure(error.code || "invalid", error.message);
          discard();
        });
    function bind(row, message, turn) {
      const entry = { message, turn, key: row.key, textAt: message.at };
      if (gemini && message.status === "complete")
        entry.completedAt = message.at;
      known.set(row.el, entry);
      if (row.key) keys.set(row.role + ":" + row.key, entry);
      dirty.set(message.id, message);
      return entry;
    }
    function add(row, turn, data) {
      const user = row.role === "user";
      const message = {
        ...data,
        id: uuid(),
        at: Date.now(),
        index: index++,
        turnId: turn.id,
        version: user ? 1 : ++turn.version,
        parentId: user ? turn.parentId : turn.user?.message.id || null,
      };
      const entry = bind(row, message, turn);
      if (user) turn.user = entry;
      else turn.answer = entry;
      return entry;
    }
    function newTurn(parentId) {
      return { id: uuid(), parentId: parentId || null, version: 0 };
    }
    function update(entry, next) {
      if (JSON.stringify(entry.message) === JSON.stringify(next)) return false;
      if (entry.message.text !== next.text) entry.textAt = Date.now();
      if (gemini && next.status === "complete")
        entry.completedAt ??= Date.now();
      entry.message = next;
      dirty.set(next.id, next);
      return true;
    }
    // A Gemini source chip can be inserted between rendered words. Ignore
    // only the citation nodes, keeping ordinary links in their original order.
    function geminiProse(message) {
      let text = "";
      function visit(node) {
        if (typeof node === "string") {
          text += node;
          return;
        }
        const link = message.links[node.ref];
        if (link?.kind === "citation") return;
        if (link) text += "\n" + link.url + "\n";
        if (node.tag === "br" || node.tag === "hr") text += "\n";
        for (const child of node.children) visit(child);
      }
      if (message.tree) visit(message.tree);
      return text.trim();
    }
    // Gemini can replace an ordinary anchor with its label alone when
    // rendering a completed turn. Keep the original tree and link indices
    // together. A still-visible chip may receive more cards in this frame.
    function keepGeminiLinks(old, data) {
      if (!old.links.some((l) => l.kind === "link" && l.url)) return data;
      const at = new Map(data.links.map((l) => [l.position, l]));
      const match = (l) => {
        const next = at.get(l.position);
        return next?.kind === l.kind && next.label === l.label ? next : null;
      };
      if (!old.links.some((l) => l.kind === "link" && l.url && !match(l)?.url))
        return data;
      // Only fill a remounted, previously empty chip when its label is
      // unique in both renders and the exact occurrence is unchanged.
      const repeated = new Set();
      for (const message of [old, data]) {
        const seen = new Set();
        for (const { kind, label } of message.links) {
          if (kind !== "citation") continue;
          if (seen.has(label)) repeated.add(label);
          seen.add(label);
        }
      }
      const links = old.links.map((l) => {
        const next = match(l);
        if (!next?.url) return l;
        if (
          l.chipId &&
          l.chipId !== next.chipId &&
          (l.url ||
            !next.chipId ||
            !l.label ||
            repeated.has(l.label) ||
            JSON.stringify(l.path) !== JSON.stringify(next.path) ||
            JSON.stringify(l.sourceIds) !== JSON.stringify(next.sourceIds))
        )
          return l;
        return { ...next, blockId: l.blockId, path: l.path };
      });
      return { ...data, tree: old.tree, links };
    }
    // Doubao can expose completion controls while it is still rendering the
    // last answer. A Markdown "|" may become a table several frames later.
    // Only accept growth on this send's own answer, never a different reply.
    function stillRendering(entry, turn, data) {
      const old = entry.message;
      if (
        old.status !== "complete" ||
        ticket?.answer !== entry ||
        ticket.left ||
        ticket.turn !== turn ||
        turn?.answer !== entry
      )
        return false;
      if (
        gemini &&
        turn.user &&
        data.status === "complete" &&
        Date.now() - entry.completedAt <= 8000 &&
        data.links.some((l) => l.kind === "citation")
      ) {
        const prior = geminiProse(old);
        if (prior && geminiProse(data).startsWith(prior)) return true;
      }
      if (Date.now() - entry.textAt > 8000) return false;
      if (data.text.startsWith(old.text)) return true;
      // ChatGPT can paint a provisional message, then replace it with
      // animated words after the turn wrapper already says "complete".
      // This is still the same bound reply to the same send.
      if (chatgpt && entry.key && data.status === "complete") return true;
      if (!old.text.trimStart().startsWith("|")) return false;
      const hasTable = (n) => n.tag === "table" || n.children?.some(hasTable);
      if (!hasTable(data.tree)) return false;
      // Compare visible cells, ignoring Markdown column dividers/alignment.
      const prefix = old.text
        .split("\n")
        .filter((line) => !/^[\s|:-]+$/.test(line))
        .join("")
        .replace(/[|\s]/g, "");
      return data.text.replace(/\s/g, "").startsWith(prefix);
    }
    function commit() {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (discarded || !dirty.size) return pending;
      const packet = {
        path: currentPath,
        seq: ++seq,
        messages: [...dirty.values()],
        gaps: [...gaps],
      };
      dirty.clear();
      pending = pending
        .then(async () => {
          if (discarded || failed) return;
          Object.assign(packet, { id, epoch });
          if (offset)
            packet.messages = packet.messages.map((m) => ({
              ...m,
              index: m.index + offset,
            }));
          // Retry only transport failures, never a rejection by the worker.
          const res = await runtime("write", packet).catch(() =>
            runtime("write", packet),
          );
          if (!res?.ok || res.seq !== packet.seq)
            throw Error(res?.error || "后台未确认随聊保存");
        })
        .catch((error) => {
          failed = error;
          if (!discarded && active === api)
            reportFailure(
              "storage",
              "保存失败，请检查本机剩余空间，最后一轮可能不完整。",
            );
          if (!stopping) end("保存失败，尾段可能缺失");
        });
      return pending;
    }
    function detach() {
      if (stopping) return;
      stopping = true;
      abort.abort();
      observer.disconnect();
      clearTimeout(scanTimer);
      clearTimeout(saveTimer);
      clearInterval(watchdog);
      for (const timer of cardTimers.values()) clearTimeout(timer);
      cardTimers.clear();
      for (const timer of stableTimers) clearTimeout(timer);
      if (live && site.stream && chrome.runtime?.id)
        window.dispatchEvent(new Event("bcl-organic-stream-end"));
      streams.clear();
      changed.clear();
    }
    function discard() {
      discarded = true;
      detach();
      dirty.clear();
      if (active === api) active = null;
    }
    async function freeze() {
      detach();
      await commit();
      if (active === api) active = null;
      if (failed) throw failed;
    }
    function end(reason) {
      if (stopping) return;
      if (
        !site.stream &&
        automatic &&
        !lastTurn &&
        !failure &&
        reason &&
        !ticket?.left &&
        reason !== "已切换会话" &&
        reason !== "原页已离开，请核对最后保存时间"
      )
        reportFailure("unconfirmed", reason + "，本轮未保存。请核对原页。");
      if (active === api) active = null;
      sealing = freeze()
        .catch(() => {
          reason = "保存失败，尾段可能缺失";
        })
        .then(async () => {
          if (!discarded && id && chrome.runtime?.id)
            await runtime("sealed", { id, epoch, reason });
        })
        .catch(() => {});
      return sealing;
    }

    // A provisional chat can mount an unkeyed question AND a generating
    // answer before replacing both nodes. The address and DOM may change
    // on different frames. Reuse the pending turn, including its stream.
    function reattach(row, entry) {
      known.set(row.el, entry);
      if (entry.key && entry.key !== row.key)
        keys.delete(row.role + ":" + entry.key);
      entry.key = row.key;
      if (row.key) keys.set(row.role + ":" + row.key, entry);
      changed.add(row.el);
    }
    // Gemini can remount BOTH messages of a follow-up, without changing
    // the URL. Its per-turn wrapper survives changes to provisional keys.
    // Never match a repeated question by its text or list position alone.
    function geminiTurn(row) {
      const id = row?.el.closest(".conversation-container[id]")?.id;
      return /^[a-f\d]{16}$/i.test(id) ? id : "";
    }
    function geminiPredecessor(rows, question) {
      const at = rows.indexOf(question);
      const previous = rows[at - 1];
      return (
        previous?.role === "assistant" &&
        rows[at - 2]?.role === "user" &&
        geminiTurn(previous) === geminiTurn(rows[at - 2]) &&
        geminiTurn(previous)
      );
    }
    function matchesGeminiTurn(rows, question) {
      const id = geminiTurn(question);
      if (!id) return false;
      if (ticket.container) return ticket.container === id;
      // Gemini first paints an unnumbered question and a response-container.
      // A second later it can replace the entire pair (including the user).
      // Require the same numbered preceding exchange and an unused new id.
      return (
        ticket.predecessor &&
        Date.now() - ticket.at < 15000 &&
        ticket.predecessor === geminiPredecessor(rows, question) &&
        !rows.slice(0, rows.indexOf(question)).some((r) => geminiTurn(r) === id)
      );
    }
    function restoreGeminiTail(rows) {
      if (
        !ticket?.turn ||
        ticket.left ||
        ticket.regenerate ||
        ticket.turn !== lastTurn ||
        Date.now() - ticket.at > 600000 ||
        (lastTurn.answer && lastTurn.answer.message.status !== "generating")
      )
        return;
      const question = rows.at(-2),
        answer = rows.at(-1);
      // The wrapper can receive an id after its first animation frame.
      if (
        question?.role !== "user" ||
        answer.role !== "assistant" ||
        !matchesGeminiTurn(rows, question) ||
        question.el.parentElement !== answer.el.parentElement ||
        wasThere(question) ||
        wasThere(answer)
      )
        return;
      const user = get(question),
        reply = get(answer);
      if (
        (user && user !== lastTurn.user) ||
        (reply && reply !== lastTurn.answer) ||
        (user && reply) ||
        evidence.read(question, { thought: false }).text !==
          lastTurn.user.message.text
      )
        return;
      const prefix = lastTurn.answer && geminiProse(lastTurn.answer.message);
      if (
        prefix &&
        !geminiProse(evidence.read(answer, { thought: false })).startsWith(
          prefix,
        )
      )
        return;
      ticket.container = geminiTurn(question);
      reattach(question, lastTurn.user);
      if (lastTurn.answer) reattach(answer, lastTurn.answer);
    }
    // Gemini may spend over a minute on /app before it gives the first
    // answer a URL and replaces both elements. Only extend the lifetime of
    // an already confirmed send, never a draft or a click into history.
    function waitingForGemini() {
      return (
        gemini &&
        !permanent.test(grant.path) &&
        (path() === grant.path || path().startsWith(grant.path + "/")) &&
        lastTurn?.user?.message.index === 0 &&
        ticket?.turn === lastTurn &&
        !ticket.left &&
        !ticket.regenerate &&
        (!lastTurn.answer || lastTurn.answer.message.status === "generating") &&
        Date.now() - ticket.at < 600000
      );
    }
    function restoreEcho(rows) {
      const first = lastTurn?.user,
        row = rows[0];
      if (
        !first ||
        first.message.index !== 0 ||
        (first.key && !waitingForGemini()) ||
        permanent.test(grant.path) ||
        (lastTurn.answer && lastTurn.answer.message.status !== "generating") ||
        ticket?.turn !== lastTurn ||
        ticket.left ||
        ticket.regenerate ||
        (Date.now() - ticket.at > 15000 && !waitingForGemini()) ||
        rows.length > 2 ||
        row?.role !== "user" ||
        rows[1]?.role === "user" ||
        wasThere(row) ||
        get(row) ||
        evidence.read(row, { thought: false }).text !== first.message.text
      )
        return false;
      reattach(row, first);
      return true;
    }

    // ChatGPT can put a provisional address in history while creating a
    // conversation. Keep the send pending, without reading that destination.
    function creatingChat() {
      return (
        chatgpt &&
        currentPath === site.blank &&
        !path() &&
        /^\/c\/local-chatgpt(?:%3a|:)[\w-]{1,128}\/?$/i.test(
          location.pathname,
        ) &&
        ticket &&
        !ticket.left &&
        !ticket.regenerate &&
        Date.now() - ticket.at < 15000
      );
    }
    // A temporary address is promoted only while the same new turn is present.
    function checkScope(rows) {
      const next = path();
      if (next === currentPath) {
        restoreEcho(rows);
        return true;
      }
      const promotion =
        !permanent.test(currentPath) &&
        (permanent.test(next) || currentPath === site.blank);
      const echo =
        lastTurn &&
        rows.find((r) => r.role === "user" && get(r) === lastTurn.user);
      const justSent =
        ticket && Date.now() - ticket.at < 15000 && !ticket.regenerate;
      const incoming =
        justSent &&
        !ticket.turn &&
        !ticket.left &&
        (site.stream || rows.length <= 2) &&
        rows.some((r) => r.role === "user" && !get(r) && !wasThere(r));
      const pending = justSent || waitingForGemini();
      if (promotion && (echo || incoming || (pending && restoreEcho(rows)))) {
        currentPath = next;
        if (lastTurn?.user)
          dirty.set(lastTurn.user.message.id, lastTurn.user.message);
        return true;
      }
      // The URL can change before React removes old rows or mounts the echo.
      // Wait without accepting any content from the unconfirmed destination.
      if (
        promotion &&
        pending &&
        !ticket.left &&
        (!lastTurn ||
          !rows.length ||
          (rows.length <= 2 &&
            !rows.some(
              (r) =>
                r.role === "user" && evidence.read(r, { thought: false }).text,
            )))
      )
        return false;
      if (automatic && !site.stream && !lastTurn && ticket && !ticket.left)
        reportFailure(
          "unconfirmed",
          "已切换对话，未能关联首问。请核对当前会话，必要时可保存已加载对话。",
        );
      end("已切换会话");
      return false;
    }

    function onAction(event, send) {
      if (!event.isTrusted || stopping || !(event.target instanceof Element))
        return;
      const el = event.target;
      // Freeze pending DOM edits before the site's own handler can replace
      // the answer. A fast stop/retry may arrive inside our debounce window.
      const flushReply =
        send && gemini && ticket?.answer?.message.status === "generating";
      if (flushReply || changed.size || path() !== currentPath) {
        scan(flushReply);
        if (stopping) return;
      }
      if (event.type === "click") {
        if (
          !send &&
          ticket &&
          !el.closest(composer) &&
          !el.closest(rowSelector)
        )
          ticket.left = true;
        // A rejected/empty send must not authorize the history the user
        // opens next. Cancel before the site's navigation handler runs.
        if (!send && ticket && !ticket.turn && !el.closest(composer)) {
          ticket = null;
          if (automatic && !lastTurn) {
            end("");
            return;
          }
        }
        const row = el.closest(rowSelector);
        const entry = row && known.get(row);
        if (
          el.closest("[data-testid=message_action_edit]") ||
          (deepseek && el.closest('[aria-label="编辑"],[aria-label=Edit i]'))
        ) {
          editing = entry || null;
          return;
        }
        if (
          el.closest(
            "[data-testid=chat_input_local_break_button],[data-testid=stop_generate_button]" +
              (deepseek
                ? ',[aria-label="停止生成"],[aria-label="Stop generating" i]'
                : !site.stream
                  ? ',button[data-testid=stop-button],button[aria-label="Stop response" i],button[aria-label="Stop generating" i],button[aria-label="停止生成"],button[aria-label="停止回答"]'
                  : ""),
          )
        ) {
          if (lastTurn?.answer?.message.status === "generating") {
            const a = lastTurn.answer;
            update(a, { ...a.message, status: "stopped" });
            commit();
          }
          return;
        }
        if (
          el.closest("[data-testid=message_action_regenerate]") ||
          (deepseek &&
            el.closest(
              '[aria-label="重新生成"],[aria-label=Regenerate i],[aria-label=Retry i]',
            ))
        ) {
          if (!entry?.turn.user) return;
          ticket = {
            at: Date.now(),
            turn: entry.turn,
            regenerate: entry,
            packets: [],
          };
          return;
        }
      }
      if (!send) return;
      ticket = { at: Date.now(), editing, packets: [] };
      // Some apps remount the old tail before echoing a send, without
      // stable user IDs. Keep only a transient boundary from visible rows.
      if (!editing) {
        const users = evidence.rows().filter((r) => r.role === "user");
        const tail = users.at(-1);
        if (tail)
          ticket.boundary = {
            tail,
            count: users.length,
            text: evidence.read(tail, { thought: false }).text,
          };
      }
      editing = null;
      // A wrapper can finish a CSS transition without another mutation
      // inside the message. Recheck this send, never an idle conversation.
      if (!site.stream) queueScan();
    }
    // Read a short-lived visible popover immediately, then cover its fade-in.
    // Moving to a different chip must not cancel a pending read on this one.
    function watchGeminiCard(owner, chip) {
      const entry = known.get(owner);
      const open = () =>
        chip.querySelector("button[aria-haspopup=dialog][aria-expanded=true]");
      if (!entry || entry.message.role !== "assistant" || !open()) return false;
      function recheck(last) {
        cardTimers.delete(chip);
        if (
          stopping ||
          !chip.isConnected ||
          !owner.contains(chip) ||
          known.get(owner) !== entry ||
          !open()
        )
          return;
        if (!last) cardTimers.set(chip, setTimeout(recheck, 430, true));
        changed.add(owner);
        scan();
      }
      if (!cardTimers.has(chip))
        cardTimers.set(chip, setTimeout(recheck, 70, false));
      return true;
    }
    function onChanges(changes) {
      let urgent = false,
        relevant = false;
      const portal = (deepseek || !site.stream) && evidence.portalRow();
      for (const mutation of changes) {
        const el =
          mutation.target.nodeType === 1
            ? mutation.target
            : mutation.target.parentElement;
        if (!el) continue;
        const owner = el.closest(rowSelector);
        // In ChatGPT's transcript UI the disclosure and response are
        // siblings. Attribute late activity only to its own visible reply.
        if (chatgpt && !owner) {
          const turn = el.closest("[data-talvt-turn-state]");
          if (turn) {
            for (const response of turn.querySelectorAll(
              "[data-turn-response]",
            )) {
              if (known.has(response)) {
                changed.add(response);
                relevant = true;
              }
            }
          }
        }
        // DeepSeek mounts the finished reply's toolbar beside the message,
        // sometimes a few frames after the last token. It can also populate
        // an existing toolbar instead of inserting the entire group.
        if (deepseek && !owner) {
          const bar =
            el.closest(".ds-message + .ds-flex") ||
            [...mutation.addedNodes].find(
              (n) => n.nodeType === 1 && n.matches(".ds-message + .ds-flex"),
            );
          const reply = bar?.previousElementSibling;
          if (reply && known.has(reply)) {
            changed.add(reply);
            relevant = true;
          }
        }
        if (
          !owner &&
          portal &&
          (!site.stream ||
            el.closest(
              ".search-view-card__title,.search-view-card__snippet,.ds-search-result,a[href]",
            ) ||
            [...mutation.addedNodes].some(
              (n) =>
                n.nodeType === 1 &&
                (n.matches(".search-view-card__title,.ds-search-result") ||
                  n.querySelector(
                    ".search-view-card__title,.ds-search-result",
                  )),
            ))
        ) {
          changed.add(portal);
          relevant = true;
        }
        if (owner) {
          changed.add(owner);
          relevant = true;
          const chip = gemini && el.closest("source-inline-chip");
          if (
            chip &&
            watchGeminiCard(owner, chip) &&
            (mutation.type === "childList" ||
              ["aria-expanded", "hidden", "aria-hidden", "href"].includes(
                mutation.attributeName,
              ))
          )
            urgent = true;
          if (
            (gemini &&
              el.closest("thinking-overlay") &&
              (mutation.type === "characterData" ||
                mutation.type === "childList")) ||
            el.closest(
              '[data-thinking-box],[class*="thinking-box-root"],[data-testid*=think],[data-testid*=search_]',
            ) ||
            mutation.attributeName === "data-status" ||
            (deepseek &&
              (el.closest(".ds-think-header,.ds-thinking-header") ||
                mutation.attributeName === "aria-expanded")) ||
            [...mutation.addedNodes].some(
              (n) =>
                n.nodeType === 1 &&
                (n.matches(
                  "[data-testid=message_action_copy],[data-testid=message_action_bar]",
                ) ||
                  n.querySelector("[data-testid=message_action_copy]")),
            )
          )
            urgent = true;
        }
        if (!owner && mutation.type === "childList") {
          if (
            el.closest("[role=tooltip]") ||
            [...mutation.addedNodes].some(
              (n) => n.nodeType === 1 && n.matches("[role=tooltip]"),
            )
          ) {
            for (const mark of document.querySelectorAll(
              "[data-testid=receive_message] [aria-describedby]",
            )) {
              changed.add(mark.closest(rowSelector));
              relevant = true;
            }
          }
          for (const n of mutation.addedNodes)
            if (
              n.nodeType === 1 &&
              (n.matches(rowSelector) || n.querySelector(rowSelector))
            ) {
              relevant = true;
              if (n.matches(rowSelector)) {
                changed.add(n);
                if (ticket && !ticket.turn) urgent = true;
              }
              for (const child of n.querySelectorAll(rowSelector))
                changed.add(child);
            }
        }
      }
      if (path() !== currentPath || urgent) scan();
      else if (relevant) queueScan();
    }
    function queueScan() {
      if (!scanTimer && !stopping) scanTimer = setTimeout(scan, 160);
    }
    function scan(force = false) {
      clearTimeout(scanTimer);
      scanTimer = null;
      if (stopping) return;
      try {
        const issue = blocked();
        if (issue) {
          if (issue.code === "route" && creatingChat()) return;
          end(issue.error.replace(/[。，]$/, ""));
          return;
        }
        const rows = evidence.rows();
        if (!checkScope(rows)) return;
        if (expired()) return;
        if (gemini) restoreGeminiTail(rows);
        const lastUser = rows.findLast((r) => r.role === "user");
        let previous,
          instant = false;
        for (const row of rows) {
          let entry = get(row);
          const isUser = row.role === "user";
          const sent =
            ticket &&
            !ticket.turn &&
            row === lastUser &&
            (!wasThere(row) || ticket.editing);
          if (isUser) {
            if (sent && (!entry || ticket.editing === entry)) {
              const data = evidence.read(row, { thought: false });
              if (data.text && (!entry || data.text !== entry.message.text)) {
                const before = ticket.boundary;
                if (
                  before &&
                  (!row.key || !before.tail.key) &&
                  data.text === before.text
                ) {
                  // An identical prompt is a new turn if the previous one
                  // still precedes it, even after a full list remount.
                  const users = rows.filter((r) => r.role === "user");
                  const prior = users.at(-2);
                  const appended =
                    prior &&
                    (prior.el === before.tail.el ||
                      (prior.key && prior.key === before.tail.key) ||
                      (users.length > before.count &&
                        evidence.read(prior, { thought: false }).text ===
                          before.text));
                  if (!appended) {
                    previous = null;
                    continue;
                  }
                }
                ticket.boundary = null;
                const parent = ticket.editing
                  ? ticket.editing.message.parentId
                  : lastTurn?.answer?.message.id;
                lastTurn = ticket.turn = newTurn(parent);
                if (gemini) {
                  ticket.container = geminiTurn(row);
                  if (
                    !ticket.container &&
                    row.el.parentElement?.matches(".conversation-container")
                  )
                    ticket.predecessor = geminiPredecessor(rows, row);
                }
                if (ticket.editing) data.gaps.push("由编辑问题产生的新分支");
                entry = add(row, lastTurn, data);
                instant = true;
              }
            }
            if (!entry && !sent) {
              // During a Gemini fade-in the replacement user can be visible a
              // frame before its reply. Keep it unbound until BOTH validate.
              const awaitingReply =
                gemini &&
                row === lastUser &&
                ticket?.turn &&
                !ticket.left &&
                ticket.turn === lastTurn &&
                (!lastTurn.answer ||
                  lastTurn.answer.message.status === "generating") &&
                matchesGeminiTurn(rows, row) &&
                evidence.read(row, { thought: false }).text ===
                  lastTurn.user.message.text;
              if (!awaitingReply) ignore(row);
            }
            previous = entry || null;
            continue;
          }
          const turn = previous?.turn;
          const regenerate =
            ticket?.regenerate &&
            ticket.turn === turn &&
            (!entry || entry === ticket.regenerate) &&
            Date.now() - ticket.at < 60000;
          let data;
          // During streaming the answer alone can be remounted. Only bind a
          // single replacement directly below the recognized sent question.
          if (
            !entry &&
            !regenerate &&
            turn &&
            turn === ticket?.turn &&
            !ticket.left &&
            turn.answer?.message.status === "generating" &&
            !(
              gemini &&
              (ticket.container || ticket.predecessor) &&
              !waitingForGemini()
            ) &&
            (!turn.answer.key || waitingForGemini()) &&
            !wasThere(row) &&
            (changed.has(row.el) || waitingForGemini()) &&
            row === rows.at(-1) &&
            get(rows.at(-2)) === turn.user
          ) {
            // A provisional Gemini response ID can change even after text
            // appears. Require the exact first question and a continuation,
            // never an unrelated reply, shorter placeholder or history row.
            if (turn.answer.key && turn.answer.message.text) {
              if (
                !row.key ||
                rows.length !== 2 ||
                evidence.read(rows[0], { thought: false }).text !==
                  turn.user.message.text
              )
                continue;
              data = evidence.read(row, { thought });
              if (!data.text.startsWith(turn.answer.message.text)) continue;
            }
            entry = turn.answer;
            reattach(row, entry);
          }
          if (
            !entry &&
            (!turn || (turn.answer && !regenerate) || wasThere(row))
          )
            continue;
          if (entry && turn && entry.turn !== turn && !regenerate) {
            // Editors may recycle the answer slot. Do not copy the old reply
            // into the branch while the replacement is still pending.
            if (
              ticket?.editing &&
              ticket.turn === turn &&
              !turn.answer &&
              changed.has(row.el) &&
              evidence.read(row, { thought: false }).text !== entry.message.text
            )
              entry = null;
            else continue;
          }
          if (entry && !force && !changed.has(row.el) && !regenerate) continue;
          data ??= evidence.read(row, { thought });
          if (
            regenerate &&
            ticket.regenerate.message.text === data.text &&
            !ticket.started
          )
            continue;
          if (
            entry &&
            !regenerate &&
            !data.text &&
            !entry.message.text &&
            !data.steps.length
          )
            continue;
          if (!entry || regenerate) {
            if (!turn?.user) continue;
            if (regenerate) {
              if (ticket.regenerate.message.status === "generating")
                update(ticket.regenerate, {
                  ...ticket.regenerate.message,
                  status: "interrupted",
                });
              ticket.regenerate = null;
              lastTurn = turn;
            }
            entry = add(row, turn, data);
            if (ticket?.turn === turn) {
              ticket.answer = entry;
              for (const p of ticket.packets) appendPacket(ticket, p);
              ticket.packets = [];
            }
            instant = true;
          } else {
            const old = entry.message;
            // A stopped or completed answer cannot silently revert to streaming.
            if (old.status === "stopped") data.status = "stopped";
            if (old.status === "complete" && data.status === "generating")
              data.status = "complete";
            // Gemini switches previous turns to a lightweight renderer during
            // a new send. Links, citations and entire blocks can disappear in
            // different frames. It isn't an edit of the completed answer.
            // Still accept late source cards on the original, unchanged text.
            if (
              gemini &&
              ticket &&
              !ticket.left &&
              !ticket.editing &&
              !ticket.regenerate &&
              ticket.turn !== entry.turn &&
              old.status === "complete" &&
              old.text
            ) {
              if (old.text !== data.text) continue;
              data = keepGeminiLinks(old, data);
            }
            // Also guard against the current chip fading out and back in.
            if (
              gemini &&
              old.status === "complete" &&
              old.text !== data.text &&
              old.links.some((l) => l.kind === "citation") &&
              data.links.filter((l) => l.kind === "citation").length <
                old.links.filter((l) => l.kind === "citation").length &&
              geminiProse(old) === geminiProse(data)
            ) {
              data = {
                ...data,
                text: old.text,
                tree: old.tree,
                links: old.links,
              };
            }
            if (
              old.status !== "generating" &&
              old.text &&
              data.text &&
              old.text !== data.text &&
              !stillRendering(entry, turn, data)
            ) {
              if (!old.gaps.includes("版本关系待确认")) {
                update(entry, {
                  ...old,
                  gaps: [...old.gaps, "版本关系待确认"],
                });
                if (entry.turn.answer === entry) {
                  data.gaps.push("版本关系待确认");
                  const previousAnswer = entry;
                  entry = add(row, entry.turn, data);
                  if (ticket?.answer === previousAnswer) ticket.answer = entry;
                }
              }
            } else if (update(entry, evidence.merge(old, data))) {
              if (
                old.status !== data.status ||
                (old.status === "complete" &&
                  old.text !== entry.message.text) ||
                entry.message.steps.length !== old.steps.length ||
                ((gemini || chatgpt) &&
                  entry.message.links.some(
                    (link, i) =>
                      link.kind === "citation" &&
                      link.url &&
                      (!old.links[i]?.url ||
                        (link.targets?.length ?? 1) >
                          (old.links[i]?.targets?.length ?? 1)),
                  )) ||
                entry.message.steps.some(
                  (step, i) =>
                    step.kind === "search" &&
                    (step.results.length !== old.steps[i]?.results?.length ||
                      step.queries.length !== old.steps[i]?.queries?.length),
                )
              )
                instant = true;
            }
          }
          known.set(row.el, entry);
          if (
            entry.turn.answer === entry &&
            entry.message.status === "complete"
          )
            completeDetails(row.el, entry);
        }
        changed.clear();
        if (!dirty.size) return;
        if (instant || force) commit();
        else saveTimer ??= setTimeout(commit, 1800);
      } catch {
        end("页面结构变化，已停止记录，请核对最后一轮");
      }
    }
    function appendPacket(t, step) {
      if (!t.answer) {
        if (t.packets.length < 64) t.packets.push(step);
        else gaps.add("检索证据过多，有片段未保存");
        return;
      }
      const m = t.answer.message;
      if (m.steps.some((s) => s.id === step.id)) return;
      if (m.steps.length >= 500) {
        gaps.add("已达过程记录上限，部分检索证据未保存");
        dirty.set(m.id, m);
        return;
      }
      // The original panel keeps precedence. Stream packets are supplemental
      // evidence, never a claim about how many searches the model performed.
      const steps = [...m.steps, step].sort(
        (a, b) => a.observedAt - b.observedAt,
      );
      update(t.answer, evidence.finalize({ ...m, steps }));
      saveTimer ??= setTimeout(commit, 1800);
    }
    function stream(event) {
      const m = event.data;
      if (
        event.origin !== location.origin ||
        event.source !== window ||
        m?.source !== "GEO_PULSE_SSE" ||
        m.organic !== marker ||
        !/^live_[a-f0-9-]{36}$/.test(m.streamId) ||
        stopping
      )
        return;
      if (path() !== currentPath) scan();
      if (stopping) return;
      if (m.type === "SSE_START") {
        if (
          !ticket ||
          Date.now() - ticket.at > 20000 ||
          streams.size >= 12 ||
          streams.has(m.streamId)
        )
          return;
        streams.set(m.streamId, ticket);
        ticket.started = true;
        queueScan();
        return;
      }
      const owner = streams.get(m.streamId);
      if (!owner) return;
      if (m.type === "SSE_END") {
        streams.delete(m.streamId);
        return;
      }
      if (m.type === "SSE_CHUNK" && m.confirmed === true) {
        // Corroborate a stable rendered answer, never use EOF as completion.
        const entry = owner.answer;
        if (
          !entry ||
          !entry.message.text ||
          entry.message.status !== "generating"
        )
          return;
        if (
          entry.key &&
          m.messageId != null &&
          String(m.messageId) !== entry.key
        )
          return;
        const text = entry.message.text;
        const timer = setTimeout(() => {
          stableTimers.delete(timer);
          if (
            stopping ||
            owner !== ticket ||
            entry !== owner.turn?.answer ||
            owner.regenerate
          )
            return;
          scan(true);
          if (
            stopping ||
            entry.message.status !== "generating" ||
            text !== entry.message.text
          )
            return;
          const row = evidence.rows().find((r) => get(r) === entry);
          if (row && evidence.read(row, { thought: false }).text === text) {
            update(entry, { ...entry.message, status: "complete" });
            completeDetails(row.el, entry);
            commit();
          }
        }, 1500);
        stableTimers.add(timer);
        return;
      }
      if (m.type === "TRUNCATED" || m.type === "BLOCKED") {
        gaps.add(
          m.type === "TRUNCATED"
            ? "流式证据超限，可能有遗漏"
            : "请求受限，请核对原页",
        );
        if (owner.answer)
          dirty.set(owner.answer.message.id, owner.answer.message);
        return;
      }
      if (
        m.type !== "SEARCH" ||
        !Number.isSafeInteger(m.packet) ||
        !Number.isSafeInteger(m.part)
      )
        return;
      const clean = (s, n) =>
        typeof s === "string"
          ? s
              .slice(0, n)
              .replace(
                /https?:\/\/[^\s]+/g,
                (raw) => safe(raw) || "[已清理网址]",
              )
          : "";
      function safe(raw) {
        if (typeof raw !== "string" || raw.length > 4096) return "";
        try {
          const u = new URL(raw);
          if (!/^https?:$/.test(u.protocol) || u.username || u.password)
            return "";
          for (const k of [...u.searchParams.keys()])
            if (collectorPrivateParam(k)) u.searchParams.delete(k);
          u.hash = collectorSafeHash(u.hash);
          return u.href;
        } catch {
          return "";
        }
      }
      const list = (a, n) => (Array.isArray(a) ? a.slice(0, n) : []);
      const queries = list(m.queries, 30)
        .map((q) => clean(q, 500))
        .filter(Boolean);
      const results = list(m.results, 40)
        .filter((r) => safe(r?.url))
        .map((r, i) => ({
          title: clean(r.title, 500),
          snippet: clean(r.snippet, 1200),
          url: safe(r.url),
          explicitStreamRank: Number.isSafeInteger(r.explicitStreamRank)
            ? r.explicitStreamRank
            : null,
          observedOrder: Number.isSafeInteger(r.rank) ? r.rank : i + 1,
        }));
      const text = list(m.summaries, 30)
        .map((s) => clean(s, 500))
        .join("\n");
      if (!queries.length && !results.length && !text) return;
      appendPacket(owner, {
        kind: "search",
        id: m.streamId + "-" + m.packet + "-" + m.part,
        title: "同源流补充 · 不计作原页资料",
        text,
        queries,
        results,
        observedAt: Date.now(),
        provenance: "同源流",
        expectedQueries: null,
        expectedResults: null,
      });
    }
    async function check() {
      scan(true);
      await commit();
      if (failed) throw failed;
      if (stopping) throw Error("页面已变化，请重新开始");
    }
    function expired() {
      if (!ticket || ticket.turn || Date.now() - ticket.at <= 15000)
        return false;
      ticket = null;
      if (!automatic || lastTurn) return false;
      reportFailure(
        "unconfirmed",
        "网页还未显示已发送的问题，未保存草稿。自动记录仍开启，下次发送时会重试。",
      );
      end("未识别到已发送的问题");
      return true;
    }
    async function start() {
      const rows = evidence.rows();
      if (!live) {
        if (!rows.length) throw Error("当前没有可保存的对话");
        gaps.add("仅保存当时已加载内容，较早消息或未展开的资料可能缺失");
        for (const row of rows) {
          const data = evidence.read(row, { thought });
          if (row.role === "user" || !lastTurn || lastTurn.answer)
            lastTurn = newTurn(lastTurn?.answer?.message.id);
          if (row.role === "assistant" && !lastTurn.user)
            data.gaps.push("没有可核对的前置问题");
          if (data.status === "generating") {
            data.status = "unknown";
            data.gaps.push("仅保存当时的可见片段");
          }
          add(row, lastTurn, data);
        }
        await freeze();
        const res = await runtime("sealed", { id, epoch, reason: "" });
        if (!res?.ok) throw Error(res?.error || "未确认保存");
        return;
      }
      for (const row of rows) ignore(row);
      gaps.add(
        epoch > 1
          ? "已从暂停处另起一段，空档未记录"
          : "从开启后的新问题开始记录",
      );
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "data-status",
          "aria-expanded",
          "hidden",
          "href",
          "data-copy-href",
          "aria-hidden",
          "data-message-id",
          "data-thinking-box",
          "aria-describedby",
          ...(deepseek ? ["aria-label"] : []),
          ...(!site.stream
            ? [
                "data-talvt-turn-state",
                "data-final-response",
                "data-open",
                "data-is-streaming",
                "aria-busy",
                "inert",
                "aria-controls",
                "data-state",
                "class",
              ]
            : []),
        ],
      });
      if (site.stream) window.addEventListener("message", stream, { signal });
      window.addEventListener(
        "pagehide",
        () => end("原页已离开，请核对最后保存时间"),
        { signal },
      );
      let initialRoute;
      window.addEventListener(
        "popstate",
        (event) => {
          // Some SPA routers notify popstate on their own initial push.
          // Never carry a send through a browser history traversal.
          if (
            !site.stream &&
            (!event.isTrusted ||
              (initialRoute && initialRoute === location.pathname)) &&
            ticket &&
            !ticket.left &&
            (Date.now() - ticket.at < 15000 || waitingForGemini()) &&
            !permanent.test(grant.path) &&
            (creatingChat() ||
              path() === currentPath ||
              (!permanent.test(currentPath) && permanent.test(path())))
          ) {
            initialRoute = null;
            queueScan();
            return;
          }
          if (!site.stream && !lastTurn && ticket && !ticket.turn) {
            end("已切换会话");
            return;
          }
          if (ticket) ticket.left = true;
          if (ticket && !ticket.turn) ticket = null;
          scan();
        },
        { signal },
      );
      window.navigation?.addEventListener(
        "currententrychange",
        (event) => {
          initialRoute =
            (event.navigationType === "push" ||
              event.navigationType === "replace") &&
            !permanent.test(currentPath) &&
            (permanent.test(path()) || creatingChat()) &&
            ticket &&
            !ticket.left
              ? location.pathname
              : null;
          queueScan();
        },
        { signal },
      );
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.hidden) check().catch(() => {});
          else if (gemini && ticket?.turn && !ticket.left) scan(true);
        },
        { signal },
      );
      watchdog = setInterval(() => {
        if (!chrome.runtime?.id) return discard();
        if (expired()) return;
        if (
          !site.stream &&
          ticket &&
          !ticket.left &&
          (((!ticket.answer?.message.text ||
            (chatgpt && Date.now() - ticket.answer.textAt < 5000)) &&
            (Date.now() - ticket.at < 15000 || waitingForGemini())) ||
            (gemini &&
              ticket.answer?.message.status === "generating" &&
              Date.now() - ticket.at < 600000))
        ) {
          scan(!!ticket.answer);
        } else if (
          (ticket?.answer?.key && waitingForGemini()) ||
          path() !== currentPath ||
          blocked()
        ) {
          // A new response ID can fade in after the last DOM edit. A normal
          // scan skips unchanged answers, including the old partial reply.
          scan();
        }
      }, 1500);
      if (site.stream)
        window.dispatchEvent(
          new CustomEvent("bcl-organic-stream-begin", { detail: marker }),
        );
    }
    return api;
  }

  chrome.runtime.onMessage.addListener((m, _, reply) => {
    if (
      ![
        "organic.probe",
        "organic.preferencesChanged",
        "organic.handshake",
        "organic.begin",
        "organic.freeze",
        "organic.check",
        "organic.discard",
      ].includes(m?.type)
    )
      return;
    (async () => {
      if (m.site && m.site !== site.id)
        return problem("other", "当前站点已切换");
      if (m.type === "organic.probe") return { ok: true, site: site.id };
      if (m.type === "organic.preferencesChanged") {
        configure(m.preferences);
        return { ok: true };
      }
      if (m.type === "organic.handshake") {
        if (!document.body || document.readyState === "loading")
          return problem(
            "loading",
            "正在加载" + site.name + "页面，完成后会自动连接。",
          );
        const issue = blocked();
        // The worker rechecks the document on tabs.onUpdated, including
        // the intermediate /c/...%3A... URL. A failed handshake would
        // discard a valid first send before the real URL was assigned.
        const pending = issue?.code === "route" && active?.creatingChat();
        if (issue && !pending) return issue;
        const before = revision;
        const result = await runtime("hello", {});
        if (!result?.ok)
          return problem("invalid", "扩展连接已断开，请重试连接。");
        // Reconcile a missed preference broadcast on a restored/frozen tab.
        if (before === revision) configure(result.preferences);
        if (pending)
          return { ...result, path: site.blank, rows: 0, pending: true };
        return {
          ...result,
          path: path(),
          rows: evidence.rows().length,
          pendingSources: active?.pendingSources || 0,
          pendingThoughts: active?.pendingThoughts || 0,
          failure,
        };
      }
      if (m.type === "organic.begin") {
        if (
          active ||
          window.organicPatrolBusy?.() ||
          blocked() ||
          path() !== m.path
        )
          throw Error("当前对话不可记录，请检查页面和采集任务");
        const session = (active = create(m));
        try {
          await session.start();
        } catch (error) {
          session.discard();
          throw error;
        }
      } else {
        if (!active || m.id !== active.id || m.epoch !== active.epoch)
          throw Error("记录已停止");
        if (m.type === "organic.discard") active.discard();
        else if (m.type === "organic.check") await active.check();
        else await active.freeze();
      }
      return { ok: true };
    })().then(reply, (error) => reply({ ok: false, error: error.message }));
    return true;
  });
  for (const event of ["keydown", "click"])
    window.addEventListener(event, gesture, { capture: true });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) boot();
  });
  boot();
})();
