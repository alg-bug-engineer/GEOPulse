/**
 * BrandCiteLab Content Script v4.0
 * 升级点：接收 MAIN 环境 interceptor.js 发来的 SSE_START / SSE_CHUNK / SSE_END 信号，
 * 优先依据网络层流结束信号精准收尾，并自动合并 SSE 底层 JSON 抓取的外链与 DOM 外链。
 */
if (!window.__GEO_PULSE_CONTENT_V4__) {
  window.__GEO_PULSE_CONTENT_V4__ = true;

  const ADAPTERS = {
    doubao: {
      match: () => location.hostname.includes("doubao.com"),
      name: "豆包",
      inputSelectors: [
        'textarea[data-testid="chat_input_input"]',
        'div[contenteditable="true"][data-testid*="input"]',
        'div[contenteditable="true"][role="textbox"]',
        'textarea[placeholder*="发消息"]',
        'textarea[placeholder*="问"]',
        'div[contenteditable="true"]',
        'textarea'
      ],
      sendSelectors: [
        'button[data-testid="chat_input_send_button"]',
        'div[data-testid="chat_input_send_button"]',
        'button[aria-label*="发送"]',
        'button[type="submit"]'
      ],
      messageSelectors: [
        '[data-testid="message_text_content"]',
        '[data-testid="receive_message"]',
        '[class*="message-content"]',
        '[class*="markdown"]',
        '.markdown-body'
      ],
      stopBtnSelectors: [
        'button[data-testid="chat_input_stop_button"]',
        '[data-testid="chat_input_stop_button"]',
        'button[aria-label*="停止"]'
      ]
    },
    deepseek: {
      match: () => location.hostname.includes("deepseek.com"),
      name: "DeepSeek",
      inputSelectors: ['#chat-input', 'textarea[placeholder*="DeepSeek"]', 'textarea'],
      sendSelectors: ['button[aria-label*="发送"]', 'button[type="submit"]'],
      messageSelectors: ['.ds-assistant-message-main-content', '.ds-markdown', '[class*="markdown"]'],
      stopBtnSelectors: ['button[aria-label*="停止"]']
    },
    yuanbao: {
      match: () => location.hostname.includes("yuanbao.tencent.com"),
      name: "腾讯元宝",
      inputSelectors: ['div[contenteditable="true"]', 'textarea'],
      sendSelectors: ['[aria-label="发送"]', 'button[class*="send"]', 'span[class*="send"]'],
      messageSelectors: ['[class*="hyc-content-md"]', '.markdown-body'],
      stopBtnSelectors: ['button[class*="stop"]']
    },
    kimi: {
      match: () => ["kimi.moonshot.cn", "www.kimi.com"].includes(location.hostname),
      name: "Kimi",
      inputSelectors: ['.chat-input-editor[data-lexical-editor="true"]', '[role="textbox"][contenteditable="true"]', 'div[contenteditable="true"]', 'textarea'],
      sendSelectors: ['.send-button-container:has(.send-icon)', 'button[class*="send"]', 'button[type="submit"]'],
      messageSelectors: ['.process-flow__entry.is-body-text .markdown', '.markdown-container > .markdown', '.markdown-body', '.markdown'],
      stopBtnSelectors: ['button[class*="stop"]', 'button[aria-label*="停止"]']
    },
    chatgpt: {
      match: () => location.hostname.includes("chatgpt.com"),
      name: "ChatGPT",
      inputSelectors: ['#prompt-textarea', 'div[contenteditable="true"]', 'textarea'],
      sendSelectors: ['button[data-testid="send-button"]', 'button[aria-label*="Send"]', 'button[aria-label*="发送"]', 'button[type="submit"]'],
      messageSelectors: ['[data-final-response] [data-markdown-text-style="assistant-message"]', '[data-markdown-text-style="assistant-message"]', 'div[data-message-author-role="assistant"] .markdown', '[data-message-author-role="assistant"]', '[data-turn="assistant"] .markdown', 'article .markdown'],
      stopBtnSelectors: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop"]', 'button[aria-label*="停止"]']
    },
    perplexity: {
      match: () => location.hostname.includes("perplexity.ai"),
      name: "Perplexity",
      inputSelectors: ['textarea[placeholder*="Ask"]', 'div[contenteditable="true"]', 'textarea'],
      sendSelectors: ['button[aria-label*="Submit"]', 'button[type="submit"]'],
      messageSelectors: ['.prose', '[class*="markdown"]'],
      stopBtnSelectors: ['button[aria-label*="Stop"]', 'button[aria-label*="停止"]']
    }
  };

  // Only streams that start during the current question may influence settling.
  let sseState;
  function resetSseState() {
    sseState = { seen: false, streams: new Set(), urls: new Set(), completedAnswer: undefined };
  }

  window.addEventListener("message", event => {
    if (!sseState || event.source !== window || event.data?.source !== "GEO_PULSE_SSE") return;
    const { type, streamId, urls, isDoneToken, answerText } = event.data;
    if (typeof streamId !== "string") return;
    if (type === "SSE_START") {
      sseState.seen = true;
      sseState.streams.add(streamId);
    } else if (sseState.streams.has(streamId)) {
      if (type === "SSE_CHUNK" && isDoneToken && location.hostname === "www.doubao.com"
          && typeof answerText === "string" && answerText.length > 0 && answerText.length <= 256 * 1024) {
        // Concurrent, disagreeing completions cannot be assigned to this turn.
        if (sseState.completedAnswer === undefined) sseState.completedAnswer = answerText;
        else if (sseState.completedAnswer !== answerText) sseState.completedAnswer = null;
      }
      if (Array.isArray(urls)) for (const url of urls) {
        if (sseState.urls.size < 500) sseState.urls.add(url);
      }
      if (type === "SSE_END" || isDoneToken) sseState.streams.delete(streamId);
    }
  });

  function getActiveAdapter(override) {
    const base = Object.values(ADAPTERS).find((a) => a.match()) || null;
    if (!base || !override || typeof override !== "object") return base;
    return {
      ...base,
      inputSelectors: Array.isArray(override.inputSelectors) ? [...override.inputSelectors, ...base.inputSelectors] : base.inputSelectors,
      sendSelectors: Array.isArray(override.sendSelectors) ? [...override.sendSelectors, ...base.sendSelectors] : base.sendSelectors,
      messageSelectors: Array.isArray(override.messageSelectors) ? [...override.messageSelectors, ...base.messageSelectors] : base.messageSelectors,
      stopBtnSelectors: Array.isArray(override.stopBtnSelectors) ? [...override.stopBtnSelectors, ...base.stopBtnSelectors] : base.stopBtnSelectors
    };
  }

  function isVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 10 && rect.height > 10;
  }

  function queryFirstVisible(selectors) {
    for (const sel of selectors) {
      let nodes;
      try { nodes = document.querySelectorAll(sel); } catch { continue; }
      for (const el of nodes) {
        if (isVisible(el)) return el;
      }
    }
    return null;
  }

  const doubaoTurn = '[data-testid="receive_message"]';
  const doubaoQuestion = '[data-testid="send_message"] [data-testid="message_text_content"]';
  const doubaoMarker = '[data-testid="message_action_copy"]';
  const doubaoAuxiliary = [
    '[data-testid="send_message"]', '[data-testid*="think"]', '[data-testid*="reason"]', '[data-testid*="suggest"]',
    '[class*="thinking"]', '[class*="think-"]', '[class*="reasoning"]', '[class*="suggest"]'
  ].join(",");
  const doubaoExcluded = [doubaoAuxiliary, '[data-testid*="message_action"]', '[class*="copy-btn"]', '[class*="copy-button"]',
    '[aria-hidden="true"]', '[hidden]', 'details:not([open])', 'nav', 'aside', '[role="navigation"]', 'script', 'style', 'svg'].join(",");
  const doubaoSourceCards = '[data-testid*="source_card"],[data-testid*="reference_card"],:is(article,section,div,li)[data-url]';
  const doubaoNonText = [doubaoExcluded, doubaoSourceCards].join(",");
  let doubaoTextStyles;

  function rendered(el) {
    if (!el || el.closest('[hidden],[aria-hidden="true"]')) return false;
    // display: contents has no box of its own, but its children can be rendered.
    if (getComputedStyle(el).display === "contents") {
      const range = document.createRange();
      range.selectNodeContents(el);
      return getComputedStyle(el).visibility === "visible" && range.getClientRects().length > 0;
    }
    return el.checkVisibility({checkVisibilityCSS:true});
  }

  function lastRendered(selector) {
    return [...document.querySelectorAll(selector)].findLast(rendered);
  }

  function doubaoQuestionMatches(turn, prompt) {
    const question = lastRendered(doubaoQuestion);
    return question?.innerText.trim() === prompt.trim()
      && Boolean(question.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  function doubaoComplete(turn) {
    return [...turn.querySelectorAll(doubaoMarker)].some(marker =>
      marker.closest(doubaoTurn) === turn && !marker.closest(`${doubaoAuxiliary},${doubaoSourceCards},nav,aside,[role="navigation"],pre,code,details:not([open])`)
      && rendered(marker));
  }

  function doubaoBody(turn, selectors) {
    const selected = new Set();
    for (const selector of selectors) {
      if (selector === doubaoTurn) continue;
      try {
        for (const el of turn.querySelectorAll(selector)) {
          if (el.closest(doubaoTurn) === turn && !el.closest(doubaoNonText) && rendered(el)) selected.add(el);
        }
      } catch { continue; }
    }
    const blocks = [...selected].filter(block => {
      for (let p = block.parentElement; p && p !== turn; p = p.parentElement) if (selected.has(p)) return false;
      return true;
    }).sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    if (!blocks.length) return {blocks, text:""};

    // Read the browser's rendered text, including pre-wrap, table cells and code.
    // A synchronous stylesheet hides nested controls without mutating the site's DOM.
    const hideControls = blocks.some(block => block.querySelector(doubaoNonText));
    if (hideControls) {
      if (!doubaoTextStyles) {
        doubaoTextStyles = new CSSStyleSheet();
        doubaoTextStyles.replaceSync(`${doubaoTurn} :is(${doubaoNonText}) { display: none !important }`);
      }
      document.adoptedStyleSheets.push(doubaoTextStyles);
    }
    try {
      if (blocks.length === 1) return {blocks, text:blocks[0].innerText.trim()};
      const parts = blocks.map(block => block.innerText).filter(text => text.trim());
      // Preserve the browser's block separators when they separate consecutive body nodes.
      const full = turn.innerText;
      let offset = 0, text = "";
      for (const part of parts) {
        const index = full.indexOf(part, offset);
        const gap = index >= 0 ? full.slice(offset, index) : null;
        if (text) text += gap !== null && !gap.trim() ? gap : "\n";
        text += part;
        if (index >= 0) offset = index + part.length;
      }
      return {blocks, text:text.trim()};
    } finally {
      if (hideControls) document.adoptedStyleSheets.splice(document.adoptedStyleSheets.indexOf(doubaoTextStyles), 1);
    }
  }

  const semanticReplies = ['[data-message-author-role="assistant"]', '[data-turn="assistant"]', '[data-role="assistant"]', '[data-author="assistant"]'];
  function lastReply(selector, adapter) {
    if (selector === doubaoTurn && adapter.name === ADAPTERS.doubao.name) {
      const turns = [...document.querySelectorAll(selector)].filter(rendered);
      const node = turns.at(-1);
      return {count:turns.length, node, path:location.pathname, ...(node ? doubaoBody(node, adapter.messageSelectors) : {text:""})};
    }
    try {
      const nodes = [...document.querySelectorAll(selector)].filter(el => isVisible(el)
        && !el.closest('[contenteditable="true"],nav,aside,[role="dialog"],[data-message-author-role="user"],[data-turn="user"],[data-role="user"]'));
      return { count: nodes.length, node: nodes.at(-1), text: nodes.at(-1)?.innerText.trim() || "" };
    } catch { return { count:0, text:"" }; } // An obsolete remote selector should not disable local adapters.
  }

  function changedReply(baseline, prompt, adapter) {
    for (const [selector, before] of baseline) {
      const now = lastReply(selector, adapter);
      if (now.blocks && !doubaoQuestionMatches(now.node, prompt)) {
        // A long live reply can unmount the prompt. A newly created permalink
        // permits replay only. The archive must still show the exact question.
        if (before.count || before.path === now.path || !/^\/chat\/\d+$/.test(now.path)
            || lastRendered('[data-testid="send_message"]') || !doubaoComplete(now.node)) continue;
        now.needsPromptCheck = true;
      }
      if (now.text && now.text !== prompt && (now.count > before.count || (now.count === before.count && now.text !== before.text))) return now;
    }
    return {text:""};
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function setInputValue(el, text) {
    el.focus();
    await sleep(150);

    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
      const proto = el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (nativeSetter) nativeSetter.call(el, text);
      else el.value = text;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (el.isContentEditable) {
      const lexical = el.matches('.chat-input-editor[data-lexical-editor="true"]');
      if (lexical && el.textContent.trim()) {
        if (el.textContent.trim() === text.trim()) return;
        throw Object.assign(new Error("Kimi 恢复了未发送的草稿，请在 Kimi 保存或清空草稿后补采。"), {code:"DRAFT_PRESENT"});
      }
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      if (lexical) {
        const data = new DataTransfer();
        data.setData("text/plain", text);
        el.dispatchEvent(new ClipboardEvent("paste", {bubbles:true, cancelable:true, clipboardData:data}));
        await sleep(250);
        if (el.textContent.trim()) return;
      }
      document.execCommand("insertText", false, text);

    }
    await sleep(350);
  }

  function findSendButtonNearInput(inputEl, adapter) {
    const directBtn = queryFirstVisible(adapter.sendSelectors);
    if (directBtn && !directBtn.disabled && directBtn.getAttribute("aria-disabled") !== "true") return directBtn;

    let parent = inputEl.parentElement;
    for (let depth = 0; depth < 5 && parent; depth++) {
      const btns = Array.from(parent.querySelectorAll('button, div[role="button"]')).filter(
        (b) => isVisible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true"
      );
      const sendLike = btns.find((b) => {
        const label = (b.getAttribute("aria-label") || b.getAttribute("data-testid") || b.innerText || "").toLowerCase();
        return label.includes("send") || label.includes("发送");
      });
      if (sendLike) return sendLike;
      parent = parent.parentElement;
    }
    return null;
  }

  function mergeCitations(latestNode, exactScope = false, bodyBlocks = null) {
    if (!latestNode) return [];
    const map = new Map();

    function add(raw, title) {
      try {
        let url = new URL(raw);
        if (url.hostname === "link.wtturl.cn" && url.searchParams.has("target")) url = new URL(url.searchParams.get("target"));
        if (!["http:", "https:"].includes(url.protocol) || url.hostname === location.hostname) return;
        if (ADAPTERS.doubao.match()) {
          url.searchParams.delete("flow_extra");
          url.searchParams.delete("f_link_type");
        }
        map.set(url.href, {url:url.href, title:title?.trim() || url.hostname});
      } catch { /* Source cards may contain placeholders. */ }
    }
    const keep = el => !bodyBlocks || (el.closest(doubaoTurn) === latestNode && rendered(el) && !el.closest(doubaoExcluded));
    for (const root of bodyBlocks || [latestNode]) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const textParts = [];
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        if (parent && !parent.closest("a[href]") && keep(parent) && !(bodyBlocks && parent.closest(doubaoSourceCards))) {
          textParts.push(walker.currentNode.textContent);
        }
      }
      const plainUrls = textParts.join("\n").match(/https?:\/\/[^\s<>"'，。；）】]+/gi) || [];
      for (const raw of plainUrls) add(raw.replace(/[.,;!?]+$/, ""));
    }
    // A source chip can be a sibling of the body within the same assistant turn.
    for (const chip of latestNode.querySelectorAll(bodyBlocks ? "[data-copy-href],[data-url]" : "[data-copy-href]")) {
      if (keep(chip)) add(chip.dataset.copyHref || chip.dataset.url, chip.dataset.copyLabel || chip.title || chip.innerText);
    }
    const scope = exactScope ? latestNode : latestNode.closest('[data-testid="receive_message"], [data-message-author-role="assistant"]') || latestNode;
    for (const a of scope.querySelectorAll("a[href^='http']")) {
      if (keep(a) && (!bodyBlocks || a.closest(doubaoSourceCards) || bodyBlocks.some(block => block.contains(a)))) {
        add(a.href, a.innerText || a.title || a.href);
      }
    }
    return Array.from(map.values());
  }

  function conversationUrl(adapter) {
    if (adapter.name === "腾讯元宝") {
      const row = document.querySelectorAll('[data-conv-speaker="ai"][data-conv-id]');
      const id = row[row.length - 1]?.getAttribute("data-conv-id")?.match(/^([a-zA-Z0-9-]+)_\d+$/)?.[1];
      const agent = location.pathname.match(/^\/chat\/([a-zA-Z0-9-]+)/)?.[1];
      if (id && agent) return location.origin + "/chat/" + agent + "/" + id;
    }
    return location.origin + location.pathname;
  }

  // Inspect the rendered last turn of an archived conversation. A toolbar owned
  // by this reply distinguishes the final text from a pause during streaming.
  async function yuanbaoSources(turn) {
    const control = turn.querySelector('[data-toolbar-type="citation"]');
    if (!control) return [];
    const messageId = turn.getAttribute("data-conv-id");
    const expected = Number(control.getAttribute("aria-label")?.match(/\d+/)?.[0] || 0);
    const cards = () => [...document.querySelectorAll('.agent-dialogue-references__item[dt-cid]')]
      .filter(item => item.getAttribute("dt-cid") === messageId)
      .map(item => item.querySelector(".hyc-common-markdown__ref_card[data-url]")).filter(Boolean);
    if (!cards().length) control.click();
    for (let i = 0; i < 12; i++) {
      const list = cards();
      if (list.length && list.length >= expected) {
        return list.map(card => ({url:card.dataset.url, title:card.querySelector("h4")?.innerText.trim() || card.dataset.url}));
      }
      await sleep(250);
    }
    return null;
  }

  async function readArchive(platform, prompt, url) {
    const rules = {
      kimi: ['.segment-user .user-content__text', '.segment-assistant', '.process-flow__entry.is-body-text .markdown, .markdown-container > .markdown', '.speech-button, .segment-assistant-actions, .segment-assistant-action'],
      yuanbao: ['[data-conv-speaker="human"] .hyc-content-text', '[data-conv-speaker="ai"][data-conv-outputting="false"]', '.hyc-content-md', '.agent-chat__toolbar']
    };
    const rule = rules[platform];
    const adapter = ADAPTERS[platform];
    const doubao = platform === "doubao";
    if ((!doubao && !rule) || !adapter.match() || location.origin + location.pathname !== url) return null;
    const last = (root, selector) => Array.from(root.querySelectorAll(selector)).at(-1);
    const turn = doubao ? lastRendered(doubaoTurn) : last(document, rule[1]);
    if (!turn) return null;
    if (doubao) {
      if (!doubaoQuestionMatches(turn, prompt) || !doubaoComplete(turn) || queryFirstVisible(adapter.stopBtnSelectors)) return null;
    } else {
      const question = last(document, rule[0]);
      if (!question || question.innerText.trim() !== prompt.trim() ||
          !(question.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING) || !turn.querySelector(rule[3])) return null;
    }
    const node = doubao ? turn : last(turn, rule[2]);
    const body = doubao ? doubaoBody(turn, adapter.messageSelectors) : null;
    const answer = body ? body.text : node?.innerText.trim();
    if (!answer || answer === prompt.trim()) return null;
    const sources = platform === "yuanbao" ? await yuanbaoSources(turn) : [];
    if (!sources) return null;
    return {platform:adapter.name, prompt, answer, citations:[...mergeCitations(node, false, body?.blocks), ...sources], citationExtraction:"dom",
      captureMethod:"conversation", conversationUrl:url, usedSSE:false, timestamp:new Date().toISOString()};
  }

  function checkPlatformAvailability(adapter) {
    if (adapter.name === "Kimi") {
      const capacity = [...document.querySelectorAll('.modal-container .body,[role="alert"],[role="dialog"]')]
        .find(el => isVisible(el) && /too many people are chatting|当前.{0,12}(使用人数过多|访问人数较多|使用人数较多|排队人数较多)|(?:Kimi|服务|系统).{0,8}(繁忙|满载)|(?:用户|使用|聊天|对话)人数.{0,4}(过多|较多)/i.test(el.innerText));
      if (capacity) throw Object.assign(new Error("Kimi 提示当前服务繁忙，题位已保留，可稍后补采。"), {code:"PROVIDER_CAPACITY"});
    }
    const loginDialog = Array.from(document.querySelectorAll('[role="dialog"], dialog[open]'))
      .find(el => isVisible(el) && /sign in|log in|登录|验证码/i.test(el.innerText));
    const kimiLogin = adapter.name === "Kimi" && queryFirstVisible(['input[type="tel"]', 'input[placeholder="Verification code"]']);
    if (loginDialog || kimiLogin) throw Object.assign(new Error("页面要求登录，请在该平台完成登录后重试"), { code: "LOGIN_REQUIRED" });
  }

  async function waitForGenerationComplete(adapter, baseline, promptText) {
    const start = Date.now();
    let lastText = "";
    let stableSince = 0;

    let lastProgress = start;
    let observedText = "";
    let wake, lastRead = 0;
    const observer = new MutationObserver(() => {
      if (wake && performance.now() - lastRead >= 250) wake();
    });
    observer.observe(document.body, {childList:true, subtree:true, characterData:true});
    try {
      while (Date.now() - start < 240000) {
        await new Promise(resolve => {
          const timer = setTimeout(finish, 900);
          function finish() {
            clearTimeout(timer);
            wake = null;
            resolve();
          }
          wake = finish;
        });
        lastRead = performance.now();
        checkPlatformAvailability(adapter);
        const { node:latestNode, text:currentText, blocks, needsPromptCheck } = changedReply(baseline, promptText, adapter);
        if (/^(注册并重复您的请求[。.!]?|请登录后(再试|重试|继续)[。.!]?|(?:sign up|sign in) (?:and|to) (?:repeat|retry) your request[.!]?)$/i.test(currentText)) {
          throw Object.assign(new Error("平台要求登录后重试"), { code: "LOGIN_REQUIRED" });
        }
        const hasNewContent = Boolean(currentText);

        if (hasNewContent && currentText && currentText !== observedText) {
          lastProgress = Date.now();
          observedText = currentText;
        }

        // Several sites finish a search stream before the answer finishes rendering.
        const isGenerating = !!queryFirstVisible(adapter.stopBtnSelectors);
        if (!hasNewContent && !isGenerating && Date.now() - lastProgress >= 70000) break;
        if (!hasNewContent) {
          stableSince = 0;
          lastText = "";
          continue;
        }
        const complete = blocks ? doubaoComplete(latestNode) : currentText.length > 8;
        if (complete && currentText === lastText && !isGenerating) {
          if (!stableSince) stableSince = Date.now();
          if (Date.now() - stableSince >= (sseState.streams.size > 0 ? 15000 : 8000)) {
            return {
              text: currentText,
              needsPromptCheck,
              citations: mergeCitations(latestNode, false, blocks),
              usedSSE: sseState.seen,
              retrievedSourceCount: sseState.urls.size
            };
          }
        } else {
          lastText = currentText;
          stableSince = 0;
        }
      }
    } finally {
      observer.disconnect();
    }
    const timeout = Object.assign(new Error(`${adapter.name} 等待回答超时，未获得完整回答，请检查原对话`), { code: "RESPONSE_TIMEOUT" });
    if (adapter.name === ADAPTERS.doubao.name && sseState.completedAnswer) {
      timeout.replayEvidence = { prompt: promptText, conversationUrl: conversationUrl(adapter),
        streamAnswer: sseState.completedAnswer, usedSSE: true, retrievedSourceCount: sseState.urls.size };
    }
    throw timeout;
  }

  async function runSinglePrompt(promptText, adapterOverride) {
    const adapter = getActiveAdapter(adapterOverride);
    if (!adapter) throw new Error("当前页面不受支持");

    // 最多等待 12 秒让 SPA 渲染出输入框
    let inputEl = null;
    for (let i = 0; i < 24; i++) {
      checkPlatformAvailability(adapter);
      inputEl = queryFirstVisible(adapter.inputSelectors);
      if (inputEl) break;
      await sleep(500);
    }
    if (!inputEl) {
      throw Object.assign(new Error(`未在 ${adapter.name} 找到可见输入框，请确认已完成登录`), { code: "INPUT_UNAVAILABLE" });
    }

    const selectors = adapter.name === ADAPTERS.doubao.name ? [doubaoTurn] : new Set([...adapter.messageSelectors, ...semanticReplies]);
    const baseline = new Map([...selectors].map(selector => [selector, lastReply(selector, adapter)]));
    const readDraft = el => (el.value ?? (adapter.name === "Kimi" && el.isContentEditable ? el.textContent : el.innerText)).trim();
    await setInputValue(inputEl, promptText);
    checkPlatformAvailability(adapter);
    const liveInput = queryFirstVisible(adapter.inputSelectors);
    if (liveInput && liveInput !== inputEl && !readDraft(liveInput)) {
      inputEl = liveInput;
      await setInputValue(inputEl, promptText);
    }
    checkPlatformAvailability(adapter);
    if (!inputEl.isConnected || readDraft(inputEl) !== promptText.trim()) {
      const detail = adapter.name === "Kimi" ? `（草稿 ${readDraft(inputEl).length} 字，目标 ${promptText.trim().length} 字，${inputEl.isConnected ? "编辑器已连接" : "编辑器已重建"}）` : "";
      throw Object.assign(new Error("输入框未准确写入题目，已取消发送" + detail), { code: "INPUT_UNAVAILABLE" });
    }

    // Editors can remount after hydration. Resolve the live composer and its enabled send control.
    const sendControl = () => adapter.name === "Kimi"
      ? queryFirstVisible(['.send-button-container:not(.disabled) .send-icon'])
      : findSendButtonNearInput(inputEl, adapter);
    let sendBtn = sendControl();
    for (let i = 0; ["ChatGPT", "Kimi"].includes(adapter.name) && i < 16 && !sendBtn; i++) {
      inputEl = queryFirstVisible(adapter.inputSelectors) || inputEl;
      sendBtn = sendControl();
      if (!sendBtn) await sleep(250);
    }
    resetSseState();
    window.dispatchEvent(new Event("bcl-patrol-stream-begin"));
    if (adapter.name === "Kimi") {
      if (!sendBtn) throw Object.assign(new Error("Kimi 尚未启用发送按钮，题目保留在草稿中。"), {code:"INPUT_UNAVAILABLE"});
      // The site attaches its send handler to the SVG icon inside the container.
      sendBtn.dispatchEvent(new MouseEvent("click", {bubbles:true, cancelable:true, view:window}));
    } else if (sendBtn) {
      sendBtn.click();
    } else {
      for (const type of ["keydown", "keypress", "keyup"]) {
        inputEl.dispatchEvent(new KeyboardEvent(type, {
          key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true
        }));
      }
    }

    const result = await waitForGenerationComplete(adapter, baseline, promptText);
    const data = {
      platform: adapter.name,
      prompt: promptText,
      answer: result.text,
      ...(sseState.completedAnswer ? { streamAnswer: sseState.completedAnswer } : {}),
      citations: result.citations,
      citationExtraction: "dom",
      usedSSE: result.usedSSE,
      retrievedSourceCount: result.retrievedSourceCount,
      conversationUrl: conversationUrl(adapter),
      timestamp: new Date().toISOString()
    };
    if (result.needsPromptCheck) {
      throw Object.assign(new Error("豆包实时页面未显示题目，需在原对话核实"), {
        code: "SUBMISSION_UNCONFIRMED", replayEvidence: data
      });
    }
    return data;
  }

  globalThis.bclCaptureSelection = async () => {
    // Only the isolated extension button calls this handler.
    if (!navigator.userActivation.isActive) return;
    const selection = window.getSelection();
    const answer = selection.toString().trim();
    if (!answer || !selection.rangeCount) return alert("请先在当前对话选中要保存的回答。");
    const fragment = document.createElement("div");
    fragment.append(selection.getRangeAt(0).cloneContents());
    const citations = mergeCitations(fragment, true);
    const question = prompt("保存到本地历史，已绑定时同步至云空间。请输入这段回答对应的原始问题：");
    if (!question?.trim()) return;
    const result = await chrome.runtime.sendMessage({type: "SAVE_SELECTED_ANSWER", answer, citations, question});
    alert(result?.ok ? "已保存到巡检历史。" : result?.error || "保存失败");
  };

  let currentAttempt;
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "PING_ADAPTER") {
      const adapter = getActiveAdapter();
      sendResponse({ ok: !!adapter, platform: adapter ? adapter.name : null });
      return true;
    }

    if (msg.type === "READ_ARCHIVED_REPLY") {
      readArchive(msg.platform, msg.prompt, msg.url)
        .then(data => sendResponse(data ? {ok:true, data} : {ok:false}), () => sendResponse({ok:false}));
      return true;
    }

    if (msg.type === "READ_ARCHIVED_DEEPSEEK_REPLY" && location.hostname === "chat.deepseek.com") {
      // Accept only the final reply in the last turn of the exact submitted conversation.
      const turns = Array.from(document.querySelectorAll(".ds-message"));
      const node = turns.at(-1)?.querySelector(".ds-assistant-message-main-content");
      const answer = node?.innerText.trim();
      const complete = location.href.split(/[?#]/)[0] === msg.url && turns.at(-2)?.innerText.trim() === msg.prompt.trim()
        && answer && !queryFirstVisible(ADAPTERS.deepseek.stopBtnSelectors);
      sendResponse(complete ? {ok:true, data:{platform:"DeepSeek", prompt:msg.prompt, answer,
        citations:mergeCitations(node), citationExtraction:"dom", usedSSE:false, captureMethod:"conversation",
        conversationUrl:msg.url, timestamp:new Date().toISOString()}} : {ok:false});
      return;
    }

    if (msg.type === "READ_PROMPT_RESULT" || msg.type === "RUN_PROMPT") {
      const same = msg.attemptId && currentAttempt?.id === msg.attemptId;
      if (!same && msg.type === "READ_PROMPT_RESULT") {
        sendResponse({ok:false, code:"SUBMISSION_UNCONFIRMED", error:"页面已切换，无法确认上次提问结果"});
        return true;
      }
      if (!same && currentAttempt?.pending) {
        sendResponse({ok:false, code:"BUSY", error:"此页面仍在采集上一条回答"});
        return true;
      }
      if (!same) {
        const result = runSinglePrompt(msg.prompt, msg.adapterOverride)
          .then(data => ({ok:true, data}), err => ({ok:false, error:err.message, code:err.code,
            ...(err.replayEvidence ? {data:err.replayEvidence} : {})}))
          .finally(() => { currentAttempt.pending = false; sseState = null; window.dispatchEvent(new Event("bcl-patrol-stream-end")); });
        currentAttempt = {id:msg.attemptId, result, pending:true};
      }
      currentAttempt.result.then(sendResponse);
      return true;
    }
  });
}
