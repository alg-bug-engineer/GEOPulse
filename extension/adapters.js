// Ordered from the most specific composer to a labelled fallback. Never take
// selectors or commands from the site's own scripts.
const collectorAdapters = [
  {
    hosts: ["www.doubao.com"],
    platform: "豆包",
    account:
      ":is(nav,aside,#flow_chat_sidebar) [data-testid=chat_header_avatar_button]",
    history: /^\/chat\/\d+\/?$/,
    guest: "[data-testid=to_login_button]",
    user: '[data-testid="send_message"]',
    userBody: '[data-testid="message_text_content"]',
    assistant: '[data-testid="receive_message"]',
    answerBody:
      '[data-testid="message_text_content"],.markdown-body,[class*="message-content"]',
    alternateBody: ".markdown",
    excludedBody:
      '[data-testid*="source_card"],[data-testid*="reference_card"]',
    auxiliary:
      '[data-testid*="think"],[class*="thinking"],[data-testid*="reason"],[data-testid*="suggest"],[data-testid*="message_action"],nav,aside,[hidden],[aria-hidden=true]',
    complete: '[data-testid="message_action_copy"]',
    inputHint: /豆包|doubao/i,
    input: [
      '[data-testid="chat_input_input"]',
      'div.tiptap.ProseMirror[contenteditable=true]:has(p[data-placeholder*="发消息"])',
      ".guidance-input-content .ProseMirror[contenteditable=true]",
    ],
    send: [
      '[data-testid="chat_input_send_button"],#flow-end-msg-send[data-chat-action=send]',
    ],
    source: "[data-copy-href]",
    search: "[data-testid*=search_result]",
  },
  {
    hosts: ["chat.deepseek.com"],
    platform: "DeepSeek",
    history: /^\/a\/chat\/s\/[a-z0-9-]+\/?$/i,
    user: ".ds-message",
    compactReply: ".ds-markdown",
    assistant:
      ".ds-message:has(.ds-assistant-message-main-content),.ds-assistant-message-main-content",
    inputHint: /deepseek|深度求索/i,
    input: ["#chat-input"],
    send: ["#chat-send-button,[data-testid=chat-send-button]"],
    answerBody:
      ".ds-assistant-message-main-content .ds-markdown,.ds-assistant-message-main-content",
    alternateBody: ".ds-markdown",
    auxiliary:
      ".ds-think-content,.ds-think-header,[class*=thinking],nav,aside,[hidden],[aria-hidden=true]",
    source: ".ds-markdown-cite",
    search: ".ds-search-result",
  },
  {
    hosts: ["yuanbao.tencent.com"],
    platform: "腾讯元宝",
    history: /^\/chat\/[a-z0-9-]+\/[a-z0-9-]+\/?$/i,
    account: ".yb-common-nav__ft__avatar:has(img[src]) .nick-info-name",
    guest: ".agent-dialogue__tool__login,.hyc-login__close",
    answerBody: ".hyc-content-md,.markdown-body",
    compactUser: ".hyc-content-text",
    compactReply: ".hyc-content-md",
    alternateBody: '[class*="hyc-content-md"]',
    // The references drawer may be mounted inside a different turn. Only
    // yuanbaoCards() can associate its rows by the full conversation turn ID.
    auxiliary:
      ".agent-chat__toolbar,.agent-dialogue-references__item,nav,aside,[hidden],[aria-hidden=true]",
    user: "[data-conv-speaker=human]",
    userBody: ".hyc-content-text",
    assistant: "[data-conv-speaker=ai]",
    inputHint: /元宝|yuanbao/i,
    composer: "#searchbar-editor .app-search-bar",
    input: [".ql-editor"],
    send: [
      "#yuanbao-send-btn",
      "span.send-btn,[class*=SendButton_sendButton__]",
    ],
    source: ".hyc-common-markdown__ref_card",
    search: ".agent-dialogue-references__item",
  },
  {
    hosts: ["www.kimi.com", "kimi.moonshot.cn"],
    platform: "Kimi",
    account:
      ".user-area .user-profile-trigger img.user-avatar,.user-info-container .user-profile-trigger img.user-avatar,:is(nav,aside) button.user-profile",
    guest: "button.login-button",
    compactUser: ".user-content__text",
    compactReply:
      ".process-flow__entry.is-body-text,.markdown-container:has(> .markdown)",
    alternateBody: ".markdown",
    answerBody:
      ".process-flow__entry.is-body-text .markdown,.markdown-container > .markdown,.markdown-body",
    auxiliary:
      ".process-flow__entry:not(.is-body-text),nav,aside,[hidden],[aria-hidden=true]",
    user: ".segment-user",
    userBody: ".user-content__text",
    assistant: ".segment-assistant",
    inputHint: /kimi/i,
    composer: ".chat-editor-content",
    input: [".chat-input-editor[contenteditable=true]"],
    send: [".send-button-container .send-icon"],
    source: ".reference-link",
    search: ".search-result-item",
  },
  {
    hosts: ["chatgpt.com"],
    platform: "ChatGPT",
    user: "[data-message-author-role=user],[data-turn=user]",
    userBody: "[data-message-author-role=user]",
    assistant: "[data-message-author-role=assistant],[data-turn=assistant]",
    input: ["#prompt-textarea"],
    send: ["button[data-testid=send-button]"],
    source: "[data-testid*=citation]",
    search: "[data-testid=search-result]",
  },
  {
    hosts: ["www.perplexity.ai", "perplexity.ai"],
    platform: "Perplexity",
    user: "[data-testid=query],main h1",
    assistant: ".prose,[data-testid=answer]",
    input: ["#ask-input", "textarea[placeholder*=Ask]"],
    send: ["button[aria-label=Submit]"],
    source: "[data-testid*=citation]",
    search: "[data-testid=source-card]",
  },
];
const adapter = collectorAdapters.find((a) =>
  a.hosts.includes(location.hostname),
);
