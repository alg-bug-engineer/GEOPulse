/**
 * 注入目标 AI 平台网页执行的安全 DOM 探针、双通道 SSE 观察器与提问脚本
 * 移植自 extension/content.js、extension/interceptor.js 与 extension/background.js
 */

export function buildFetchSseObserverScript(sseUrlPatterns: string[]): string {
  return `(() => {
    const patterns = ${JSON.stringify(sseUrlPatterns)};
    window.__GP_SSE_BODIES__ = [];
    if (window.__GP_FETCH_HOOKED__) return;
    window.__GP_FETCH_HOOKED__ = true;
    const origFetch = window.fetch;
    window.fetch = async function (...args) {
      // Bind the stream to the turn in which the request began, even when
      // headers arrive after the next question has already started.
      const bodies = window.__GP_SSE_BODIES__;
      const res = await origFetch.apply(this, args);
      try {
        const reqUrl = typeof args[0] === 'string' ? args[0] : (args[0]?.url || args[0]?.href || '');
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        const matchesUrl = patterns.some((p) => reqUrl.includes(p));
        if ((ct.includes('text/event-stream') || matchesUrl) && res.body) {
          const cloned = res.clone();
          (async () => {
            try {
              const reader = cloned.body.getReader();
              const decoder = new TextDecoder('utf-8');
              const index = bodies.push('') - 1;
              let acc = '';
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                acc += decoder.decode(value, { stream: true });
                bodies[index] = acc;
                if (acc.length > 16 * 1024 * 1024) { acc += '\\n[超过 16 MiB，已截断]'; void reader.cancel(); break; }
              }
              acc += decoder.decode();
              bodies[index] = acc;
            } catch {}
          })();
        }
      } catch {}
      return res;
    };
  })()`
}

export function buildSessionInspectScript(expectedOrigin: string): string {
  return `(() => {
    const expectedOrigin = ${JSON.stringify(expectedOrigin)};
    if (location.origin !== expectedOrigin) return 'unknown';
    const visible = (el) => {
      if (!el || !el.getClientRects().length) return false;
      const st = getComputedStyle(el);
      if (st.visibility === 'hidden' || st.display === 'none') return false;
      return !el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    };
    const outsideAnswer = (el) =>
      !el.closest('article, [data-message-author-role], [data-testid="receive_message"], [data-markdown-text-style], .markdown, .prose, .ds-markdown');
    const matches = (selector) => {
      try {
        return [...document.querySelectorAll(selector)].filter((el) => visible(el) && outsideAnswer(el));
      } catch { return []; }
    };
    const controls = matches('button, a, [role="button"]');
    const label = (el) => (el.getAttribute('aria-label') || el.innerText || el.title || '').trim();
    const loginLabel = /^(?:log in|sign in|sign up|登录|立即登录|登录\\s*[/／或]\\s*注册|注册并登录)$/i;

    if (
      /\\/(?:login|sign-in|signin)(?:\\/|$)/i.test(location.pathname) ||
      matches('input[autocomplete="one-time-code"], input[type="password"], input[placeholder="Verification code"]').length ||
      matches('dialog[open],[role="dialog"]').some((el) => /扫码登录|手机登录|wechat qr login|sign in to continue/i.test(el.innerText))
    ) {
      return 'login';
    }

    if (location.hostname === 'www.doubao.com') {
      const avatar = matches('nav [data-testid="chat_header_avatar_button"], #flow_chat_sidebar [data-testid="chat_header_avatar_button"]')[0];
      const button = avatar?.closest('button,[role="button"]');
      if (button && button.innerText.trim() && !/登录|注册|log in|sign in|guest|游客/i.test(label(button) + button.innerText)) {
        return 'ready';
      }
    }
    if (location.hostname === 'yuanbao.tencent.com' && !controls.some((el) => loginLabel.test(label(el)))) {
      const avatar = matches('.yb-common-nav__ft__avatar')[0];
      const name = avatar?.querySelector('.nick-info-name')?.textContent?.trim();
      if (avatar?.querySelector('img[src]') && name && !/登录|游客|guest|log in|sign in/i.test(name)) return 'ready';
    }
    if ((location.hostname === 'www.kimi.com' || location.hostname === 'kimi.moonshot.cn') &&
        matches('.user-area .user-profile-trigger img.user-avatar').length) {
      return 'ready';
    }
    if (location.hostname === 'www.perplexity.ai' &&
        matches('nav button[aria-haspopup="menu"] img[alt="Profile avatar"]').length) {
      return 'ready';
    }
    if (location.hostname === 'chat.deepseek.com' && !controls.some((el) => loginLabel.test(label(el)))) {
      const historyLink = [...document.querySelectorAll('a[href^="/a/chat/s/"]')].find(outsideAnswer);
      for (let box = historyLink?.parentElement; box && box !== document.body; box = box.parentElement) {
        if (box.querySelector('textarea, [contenteditable="true"], main')) break;
        if ([...box.querySelectorAll('span,div')].some((el) =>
          !el.childElementCount && outsideAnswer(el) &&
          /^\\+?\\d{2,5}[*•]{2,}\\d{2,4}$/.test(el.textContent.trim()) &&
          el.parentElement?.querySelector('svg,img'))) {
          return 'ready';
        }
      }
    }
    if (
      matches('[data-testid="accounts-profile-button"], [data-testid="user-menu-button"], [data-testid="profile-button"], [data-testid="profile-menu-button"], [data-testid="user-profile-button"]').length ||
      controls.some((el) => /^(?:(?:open |your |my )?(?:account|profile|user)(?: menu| settings)?|log out|sign out|个人中心|(?:打开)?(?:个人资料|用户|账户|账号)菜单|个人资料|账号设置|账户设置|退出登录)$/i.test(label(el)))
    ) {
      return 'ready';
    }
    if (controls.some((el) => loginLabel.test(label(el)))) return 'guest';
    if (matches('textarea:not(:disabled):not([readonly]), [contenteditable="true"][role="textbox"], #prompt-textarea[contenteditable="true"]').length) {
      return 'composer';
    }
    return 'unknown';
  })()`
}

export interface PageAdapterRule {
  key: string
  name: string
  host: string
  url: string
  inputSelectors: string[]
  sendSelectors: string[]
  messageSelectors: string[]
  stopBtnSelectors: string[]
  captchaPatterns: string[]
}

// Stage the composer first. The main process journals the attempt before invoking
// submit, so a crash in page preparation is distinguishable from an unknown send.
export function buildPromptRunnerScript(adapter: PageAdapterRule, promptText: string, useNewChat = true, continuation?: {url:string;previousPrompt:string}): string {
  return `(async () => {
    const adapter = ${JSON.stringify(adapter)};
    const promptText = ${JSON.stringify(promptText)};
    const fresh = ${JSON.stringify(useNewChat)};
    const expected = new URL(adapter.url);
    if (location.origin !== expected.origin) return {ok:false,code:'WRONG_ORIGIN',error:'页面已跳转，未向其他站点发送问题'};
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    const isVisible = (el) => {
      if (!el) return false;
      const st = window.getComputedStyle(el);
      if (st.visibility === 'hidden' || st.display === 'none') return false;
      const r = el.getBoundingClientRect();
      return r.width > 10 && r.height > 10;
    };

    const queryFirstVisible = (selectors) => {
      for (const sel of selectors) {
        let nodes;
        try { nodes = document.querySelectorAll(sel); } catch { continue; }
        for (const el of nodes) {
          if (isVisible(el)) return el;
        }
      }
      return null;
    };

    const doubaoTurn = '[data-testid="receive_message"]';
    const doubaoQuestion = '[data-testid="send_message"] [data-testid="message_text_content"]';
    const doubaoMarker = '[data-testid="message_action_copy"]';
    const doubaoAuxiliary = '[data-testid="send_message"],[data-testid*="think"],[data-testid*="reason"],[data-testid*="suggest"],[class*="thinking"],[class*="think-"],[class*="reasoning"],[class*="suggest"]';
    const doubaoExcluded = doubaoAuxiliary + ',[data-testid*="message_action"],[class*="copy-btn"],[class*="copy-button"],[aria-hidden="true"],[hidden],details:not([open]),nav,aside,[role="navigation"],script,style,svg';
    const doubaoSourceCards = '[data-testid*="source_card"],[data-testid*="reference_card"],[data-testid*="video_card"],[data-testid*="video-card"],[data-video-url],:is(article,section,div,li)[data-url]';
    const doubaoNonText = doubaoExcluded + ',' + doubaoSourceCards;

    const rendered = (el) => {
      if (!el || el.closest('[hidden],[aria-hidden="true"]')) return false;
      if (getComputedStyle(el).display === 'contents') {
        const range = document.createRange();
        range.selectNodeContents(el);
        return getComputedStyle(el).visibility === 'visible' && range.getClientRects().length > 0;
      }
      return !el.checkVisibility || el.checkVisibility({ checkVisibilityCSS: true });
    };

    const lastRendered = (selector) => [...document.querySelectorAll(selector)].findLast(rendered);

    const doubaoQuestionMatches = (turn, prompt) => {
      const q = lastRendered(doubaoQuestion);
      return q?.innerText?.trim() === prompt.trim() &&
        Boolean(q.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING);
    };

    const doubaoComplete = (turn) => {
      return [...turn.querySelectorAll(doubaoMarker)].some((marker) =>
        marker.closest(doubaoTurn) === turn &&
        !marker.closest(doubaoAuxiliary + ',' + doubaoSourceCards + ',nav,aside,[role="navigation"],pre,code,details:not([open])') &&
        rendered(marker)
      );
    };

    let doubaoTextStyles;
    const doubaoBody = (turn, selectors) => {
      const selected = new Set();
      for (const selector of selectors) {
        if (selector === doubaoTurn) continue;
        try {
          for (const el of turn.querySelectorAll(selector)) {
            if (el.closest(doubaoTurn) === turn && !el.closest(doubaoNonText) && rendered(el)) selected.add(el);
          }
        } catch { continue; }
      }
      const blocks = [...selected].filter((block) => {
        for (let p = block.parentElement; p && p !== turn; p = p.parentElement) {
          if (selected.has(p)) return false;
        }
        return true;
      }).sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      if (!blocks.length) return { blocks, text: '' };

      const hideControls = blocks.some((b) => b.querySelector(doubaoNonText));
      if (hideControls) {
        if (!doubaoTextStyles) {
          doubaoTextStyles = new CSSStyleSheet();
          doubaoTextStyles.replaceSync(doubaoTurn + ' :is(' + doubaoNonText + ') { display: none !important }');
        }
        document.adoptedStyleSheets.push(doubaoTextStyles);
      }
      try {
        if (blocks.length === 1) return { blocks, text: blocks[0].innerText.trim() };
        const parts = blocks.map((b) => b.innerText).filter((t) => t.trim());
        const full = turn.innerText;
        let offset = 0, text = '';
        for (const part of parts) {
          const index = full.indexOf(part, offset);
          const gap = index >= 0 ? full.slice(offset, index) : null;
          if (text) text += gap !== null && !gap.trim() ? gap : '\\n';
          text += part;
          if (index >= 0) offset = index + part.length;
        }
        return { blocks, text: text.trim() };
      } finally {
        if (hideControls) {
          const i = document.adoptedStyleSheets.indexOf(doubaoTextStyles);
          if (i >= 0) document.adoptedStyleSheets.splice(i, 1);
        }
      }
    };

    const semanticReplies = ['[data-message-author-role="assistant"]', '[data-turn="assistant"]', '[data-role="assistant"]', '[data-author="assistant"]'];
    const lastReply = (selector) => {
      if (selector === doubaoTurn && adapter.key === 'doubao') {
        const turns = [...document.querySelectorAll(selector)].filter(rendered);
        const node = turns.at(-1);
        return { count: turns.length, node, path: location.pathname, ...(node ? doubaoBody(node, adapter.messageSelectors) : { text: '' }) };
      }
      try {
        const nodes = [...document.querySelectorAll(selector)].filter((el) =>
          isVisible(el) && !el.closest('[contenteditable="true"],nav,aside,[role="dialog"],[data-message-author-role="user"],[data-turn="user"],[data-role="user"]')
        );
        return { count: nodes.length, node: nodes.at(-1), text: nodes.at(-1)?.innerText?.trim() || '' };
      } catch {
        return { count: 0, text: '' };
      }
    };

    const changedReply = (baseline, prompt) => {
      for (const [selector, before] of baseline) {
        const now = lastReply(selector);
        if (!now.node || (now.blocks && !doubaoQuestionMatches(now.node, prompt))) continue;
        if (adapter.key === 'deepseek') {
          const turns = [...document.querySelectorAll('.ds-message')].filter(rendered);
          const question = turns.at(-2), reply = turns.at(-1);
          if (!reply?.contains(now.node) || question?.innerText.trim() !== prompt.trim() ||
              !reply.querySelector('.ds-assistant-message-main-content')?.contains(now.node)) continue;
        }
        if (['doubao','deepseek'].includes(adapter.key) && now.node === before.node) continue;
        if (now.text && now.text !== prompt && (now.count > before.count || (now.count === before.count && now.text !== before.text))) {
          return now;
        }
      }
      return { text: '' };
    };

    const checkAvailability = () => {
      if (/\\/(?:login|sign-in|signin)(?:\\/|$)/i.test(location.pathname) ||
          queryFirstVisible(['input[autocomplete="one-time-code"]', 'input[type="password"]'])) {
        return { code:'LOGIN_REQUIRED', error:'平台要求登录' };
      }
      if (adapter.key === 'kimi') {
        const cap = [...document.querySelectorAll('.modal-container .body,[role="alert"],[role="dialog"]')].find(
          (el) => isVisible(el) && /too many people are chatting|使用人数过多|访问人数较多|使用人数较多|繁忙|满载/i.test(el.innerText)
        );
        if (cap) return { code: 'PROVIDER_CAPACITY', error: 'Kimi 当前服务繁忙，可稍后补采' };
      }
      const loginDialog = [...document.querySelectorAll('[role="dialog"], dialog[open]')].find(
        (el) => isVisible(el) && /sign in|log in|登录|验证码|安全验证|滑动验证/i.test(el.innerText)
      );
      if (loginDialog) {
        const isCaptcha = /验证码|滑动|安全验证|captcha/i.test(loginDialog.innerText);
        return { code: isCaptcha ? 'CAPTCHA_REQUIRED' : 'LOGIN_REQUIRED', error: isCaptcha ? '触发平台安全验证，请前台完成后继续' : '平台要求登录' };
      }
      const captchaEl = queryFirstVisible(['[class*="captcha"]', '[id*="captcha"]', 'iframe[src*="captcha"]']);
      if (captchaEl) {
        return { code: 'CAPTCHA_REQUIRED', error: '检测到平台安全验证码' };
      }
      return null;
    };

    const mergeCitations = (latestNode, bodyBlocks) => {
      if (!latestNode) return [];
      const map = new Map();
      const add = (raw, title) => {
        try {
          let url = new URL(raw);
          if (url.hostname === 'link.wtturl.cn' && url.searchParams.has('target')) {
            url = new URL(url.searchParams.get('target'));
          }
          if (!['http:', 'https:'].includes(url.protocol) || url.hostname === location.hostname) return;
          map.set(url.href, { url: url.href, title: title?.trim() || url.hostname });
        } catch {}
      };
      const keep = (el) => !bodyBlocks || (el.closest(doubaoTurn) === latestNode && rendered(el) && !el.closest(doubaoExcluded));
      for (const root of bodyBlocks || [latestNode]) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const parts = [];
        while (walker.nextNode()) {
          const p = walker.currentNode.parentElement;
          if (p && !p.closest('a[href]') && keep(p) && !(bodyBlocks && p.closest(doubaoSourceCards))) {
            parts.push(walker.currentNode.textContent);
          }
        }
        const plain = parts.join('\\n').match(/https?:\\/\\/[^\\s<>"'，。；）】]+/gi) || [];
        for (const raw of plain) add(raw.replace(/[.,;!?]+$/, ''));
      }
      for (const chip of latestNode.querySelectorAll('[data-copy-href],[data-url]')) {
        if (keep(chip)) add(chip.dataset.copyHref || chip.dataset.url, chip.dataset.copyLabel || chip.title || chip.innerText);
      }
      if (bodyBlocks) {
        for(const card of latestNode.querySelectorAll('[data-video-url],[data-share-url],[data-href]')){
          if(!keep(card))continue;
          const raw = card.dataset.videoUrl || card.dataset.shareUrl || card.dataset.href;
          try{
            const host=new URL(raw).hostname;
            if(['douyin.com','iesdouyin.com','bilibili.com'].some(d=>host===d||host.endsWith('.'+d)))
              add(raw,card.title||card.innerText);
          }catch{}
        }
      }
      const scope = latestNode.closest('[data-testid="receive_message"], [data-message-author-role="assistant"]') || latestNode;
      for (const a of scope.querySelectorAll("a[href^='http']")) {
        if (keep(a) && (!bodyBlocks || a.closest(doubaoSourceCards) || bodyBlocks.some((b) => b.contains(a)))) {
          add(a.href, a.innerText || a.title || a.href);
        }
      }
      return [...map.values()];
    };

    const getConversationUrl = () => {
      if (adapter.key === 'yuanbao') {
        const row = document.querySelectorAll('[data-conv-speaker="ai"][data-conv-id]');
        const id = row[row.length - 1]?.getAttribute('data-conv-id')?.match(/^([a-zA-Z0-9-]+)_\\d+$/)?.[1];
        const agent = location.pathname.match(/^\\/chat\\/([a-zA-Z0-9-]+)/)?.[1];
        if (id && agent) return location.origin + '/chat/' + agent + '/' + id;
      }
      return location.origin + location.pathname;
    };

    const setInputValue = async (el, text) => {
      el.focus();
      await sleep(150);
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, text);
        else el.value = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (el.isContentEditable) {
        const lexical = el.matches('.chat-input-editor[data-lexical-editor="true"]');
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        if (lexical) {
          const data = new DataTransfer();
          data.setData('text/plain', text);
          el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
          await sleep(250);
          if (el.textContent.trim()) return;
        }
        document.execCommand('insertText', false, text);
      }
      await sleep(350);
    };

    const findSendBtn = (inputEl) => {
      if (adapter.key === 'kimi') {
        const kimiBtn = queryFirstVisible(['.send-button-container:not(.disabled) .send-icon']);
        if (kimiBtn) return kimiBtn;
      }
      const direct = queryFirstVisible(adapter.sendSelectors);
      if (direct && !direct.disabled && direct.getAttribute('aria-disabled') !== 'true') return direct;
      let parent = inputEl.parentElement;
      for (let d = 0; d < 5 && parent; d++) {
        const btns = [...parent.querySelectorAll('button, div[role="button"]')].filter(
          (b) => isVisible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true'
        );
        const hit = btns.find((b) => {
          const lbl = (b.getAttribute('aria-label') || b.getAttribute('data-testid') || b.innerText || '').toLowerCase();
          return lbl.includes('send') || lbl.includes('发送');
        });
        if (hit) return hit;
        parent = parent.parentElement;
      }
      return null;
    };

    // 1. 等待输入框出现
    let inputEl = null;
    for (let i = 0; i < 24; i++) {
      const avail = checkAvailability();
      if (avail) return { ok: false, ...avail };
      inputEl = queryFirstVisible(adapter.inputSelectors);
      if (inputEl) break;
      await sleep(500);
    }
    if (!inputEl) {
      return { ok: false, code: 'INPUT_UNAVAILABLE', error: '未在 ' + adapter.name + ' 找到可见输入框，请确认登录状态，若已登录请到系统与数据检查平台规则' };
    }

    const selectors = adapter.key === 'doubao' ? [doubaoTurn] : [...new Set([...adapter.messageSelectors, ...semanticReplies])];
    const baseline = new Map(selectors.map((sel) => [sel, lastReply(sel)]));

    // Loading a home URL alone does not guarantee that a SPA opened a new chat.
    const hasPriorTurn = () => {
      if (adapter.key === 'doubao') return !!lastRendered('[data-testid="send_message"],[data-testid="receive_message"]');
      if (adapter.key === 'deepseek') return !!lastRendered('.ds-message');
      return selectors.some(sel => lastReply(sel).count > 0);
    };
    const continuation = ${JSON.stringify(continuation || null)};
    const wrongSession = () => continuation ? (
      location.origin + location.pathname !== continuation.url || !hasPriorTurn() ||
      (adapter.key==="doubao" && lastRendered(doubaoQuestion)?.innerText?.trim() !== continuation.previousPrompt.trim()) ||
      (adapter.key==="deepseek" && [...document.querySelectorAll(".ds-message")].filter(rendered).at(-2)?.innerText.trim() !== continuation.previousPrompt.trim()) ||
      !document.body.innerText.split(/\\s+/).join(" ").includes(continuation.previousPrompt.trim().split(/\\s+/).join(" "))
    ) : fresh && (hasPriorTurn() ||
      (['doubao', 'deepseek'].includes(adapter.key) && location.pathname.replace(/\\/$/, '') !== expected.pathname.replace(/\\/$/, '')));
    const stale = {ok:false,code:'SESSION_NOT_EMPTY',error:'未确认空白新会话，已停止本题发送'};
    if (wrongSession()) return stale;
    await setInputValue(inputEl, promptText);
    const submit = () => {
      const blocked = checkAvailability();
      if (blocked) return {ok:false,...blocked};
      if (wrongSession()) return stale;
      if (!inputEl.isConnected || (inputEl.value ?? inputEl.innerText ?? '').trim() !== promptText.trim()) {
        return {ok:false,code:'PROMPT_MISMATCH',error:'输入框内容与原题不符，已停止发送'};
      }
      if(continuation && adapter.key==="deepseek"){
        inputEl.focus();
        return {ok:true,enter:true};
      }
      const sendBtn = findSendBtn(inputEl);
      if (adapter.key === 'kimi' && sendBtn) {
        sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      } else if (sendBtn) {
        sendBtn.click();
      } else {
        for (const type of ['keydown', 'keypress', 'keyup']) {
          inputEl.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        }
      }
      return {ok:true};
    };
    const read = async () => {
      // 2. 等待回答生成结束（最多 180 秒）
      const start = Date.now();
      let lastText = '';
      let stableSince = 0;
      let lastProgress = start;
      while (Date.now() - start < 180000) {
        await sleep(900);
        const avail = checkAvailability();
        if (avail) return { ok: false, ...avail };

        const { node: latestNode, text: currentText, blocks } = changedReply(baseline, promptText);
        const hasContent = Boolean(currentText);
        if (hasContent && currentText !== lastText) {
          lastProgress = Date.now();
        }
        const isGenerating = Boolean(queryFirstVisible(adapter.stopBtnSelectors));
        if (!hasContent && !isGenerating && Date.now() - lastProgress >= 65000) break;
        if (!hasContent) {
          stableSince = 0;
          lastText = '';
          continue;
        }
        const complete = blocks ? doubaoComplete(latestNode) : currentText.length > 8;
        const progressOnly = currentText.length < 100 && /^(我先|让我先|我来先|正在)(联网|查询|核对|搜索|检索|查一查|查一下)/.test(currentText.trim()) && !/[。！？][^\\s]/.test(currentText.trim());
        if (complete && !progressOnly && currentText === lastText && !isGenerating) {
          if (!stableSince) stableSince = Date.now();
          if (Date.now() - stableSince >= 4500) {
            return {
              ok: true,
              data: {
                searchSummary: blocks ? latestNode.innerText.match(/搜索\\s*\\d+\\s*个关键词[，,]\\s*参考\\s*\\d+\\s*篇资料/)?.[0] : undefined,
                answer: currentText,
                citations: mergeCitations(latestNode, blocks),
                conversationUrl: getConversationUrl(),
                fetchSseBodies: Array.isArray(window.__GP_SSE_BODIES__) ? window.__GP_SSE_BODIES__.slice() : []
              }
            };
          }
        } else {
          lastText = currentText;
          stableSince = 0;
        }
      }

      return { ok: false, code: 'RESPONSE_TIMEOUT', error: adapter.name + ' 等待回答超时', data: {partialAnswer:lastText, fetchSseBodies:window.__GP_SSE_BODIES__ || []} };
    };
    window.__GP_PATROL__ = {submit, read};
    return {ok:true};
  })()`
}

export const submitPromptScript = `(() => {
  const staged = window.__GP_PATROL__;
  if (!staged?.submit) return {ok:false,code:'PAGE_CHANGED',error:'提交前页面已变化'};
  const {submit, read} = staged;
  delete staged.submit;
  const result = submit();
  if (result.ok) staged.answer = read();
  return result;
})()`

export const collectAnswerScript = `(async () => {
  const pending = window.__GP_PATROL__?.answer;
  if (!pending) throw Error('提交后页面已变化，需核对原会话');
  try { return await pending; } finally { delete window.__GP_PATROL__; }
})()`
