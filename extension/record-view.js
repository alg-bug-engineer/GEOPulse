// Render the stored transcript as text nodes. Only HTTP(S) sources become links.
function recordUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === "http:" || url.protocol === "https:") return url;
  } catch { /* Old snapshots can contain incomplete links. */ }
  return null;
}

function recordElement(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function recordLink(url, label) {
  const a = recordElement("a", label);
  a.href = url.href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function appendAnswerLine(parent, line) {
  const parts = /(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>"'，。；）】]+|\*\*[^*]+\*\*|`[^`]+`)/gi;
  let end = 0;
  for (const match of line.matchAll(parts)) {
    parent.append(line.slice(end, match.index));
    const token = match[0];
    if (token.startsWith("**")) parent.append(recordElement("strong", token.slice(2, -2)));
    else if (token.startsWith("`")) parent.append(recordElement("code", token.slice(1, -1)));
    else {
      const md = /^\[([^\]]+)\]\((.*)\)$/.exec(token);
      const raw = md ? md[2] : token.replace(/[.,;!?]+$/, "");
      const url = recordUrl(raw);
      parent.append(url ? recordLink(url, md ? md[1] : raw) : token);
      if (!md && url) parent.append(token.slice(raw.length));
    }
    end = match.index + token.length;
  }
  parent.append(line.slice(end));
}

function formattedAnswer(answer) {
  const body = recordElement("div", null, "answer-body");
  let paragraph, list, code;
  for (const line of String(answer || "").split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      if (code) code = null;
      else { code = recordElement("pre"); body.append(code); }
      paragraph = list = null;
      continue;
    }
    if (code) { code.append(line + "\n"); continue; }
    const item = /^\s*(?:([-*+])|(\d+)[.)、])\s+(.+)$/.exec(line);
    if (item) {
      const tag = item[1] ? "ul" : "ol";
      if (list?.localName !== tag) { list = recordElement(tag); body.append(list); }
      const li = recordElement("li");
      if (item[2]) li.value = Number(item[2]);
      appendAnswerLine(li, item[3]); list.append(li); paragraph = null;
      continue;
    }
    list = null;
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    if (heading) {
      const h = recordElement("h4"); appendAnswerLine(h, heading[1]); body.append(h); paragraph = null;
    } else if (!line.trim()) paragraph = null;
    else {
      if (!paragraph) { paragraph = recordElement("p"); body.append(paragraph); }
      else paragraph.append(recordElement("br"));
      appendAnswerLine(paragraph, line);
    }
  }
  return body;
}

function recordCard(record, index) {
  const card = recordElement("details", null, "result-item");
  const summary = recordElement("summary");
  const meta = recordElement("div", null, "res-title");
  meta.append(recordElement("span", "#" + (index + 1), "res-idx"), recordElement("span", record.platform, "res-plat"));
  const toggle = recordElement("span", null, "record-toggle");
  toggle.append(recordElement("span", "展开详情", "when-closed"), recordElement("span", "收起详情", "when-open"));
  meta.append(toggle);
  const citations = (record.citations || []).map(c => ({ url: recordUrl(c?.url || c), title: c?.title })).filter(c => c.url);
  const rating = record.eval || {};
  const badges = recordElement("div");
  const rank = rating.mentioned ? (rating.rank ? "品牌第 " + rating.rank + " 位" : "提及品牌") : "未提及品牌";
  const method = record.captureMethod === "selection" ? "手动摘录" : record.usedSSE ? "页面正文 + 流信号" : "页面采集";
  badges.append(recordElement("span", rank, "tag " + (rating.mentioned ? "tag-ok" : "tag-miss")),
    recordElement("span", method, "tag tag-muted"), recordElement("span", "引用 " + citations.length + " 条", "tag tag-muted"));
  summary.append(meta, recordElement("div", record.prompt, "record-question"), badges);
  card.append(summary);
  card.addEventListener("toggle", () => {
    if (!card.open || card.children.length > 1) return;
    const detail = recordElement("div", null, "record-detail");
    const doubaoTranscript = record.captureMethod === "conversation" && (record.platformKey === "doubao" || record.platform === "豆包");
    const answer = doubaoTranscript ? recordElement("div", record.answer, "answer-transcript") : formattedAnswer(record.answer);
    detail.append(recordElement("h3", "提问"), recordElement("p", record.prompt, "record-input"),
      recordElement("h3", record.platform + " 的回答"), answer);
    if (doubaoTranscript && record.answerMarkdown) {
      const source = recordElement("details");
      source.append(recordElement("summary", "查看 Markdown 原文"), recordElement("pre", record.answerMarkdown, "answer-transcript"));
      detail.append(source);
    }
    detail.append(recordElement("h3", "引用来源"));
    if (citations.length) {
      const list = recordElement("ol", null, "source-list");
      for (const {url,title} of citations) {
        const li = recordElement("li");
        li.append(recordLink(url, title && title !== url.hostname ? title : url.href), recordElement("small", url.hostname));
        list.append(li);
      }
      detail.append(list);
    } else detail.append(recordElement("p", "这条记录没有保存引用来源。", "record-note"));
    const seen = new Set(citations.map(c => c.url.href));
    const inline = recordElement("ul", null, "source-list");
    for (const link of answer.querySelectorAll("a")) {
      if (seen.has(link.href)) continue;
      seen.add(link.href);
      const li = recordElement("li");
      li.append(recordLink(new URL(link.href), link.textContent));
      inline.append(li);
    }
    if (inline.childElementCount) detail.append(recordElement("h3", "回答正文中的其他链接"), inline);
    detail.append(recordElement("p", "提及竞品：" + (rating.hitCompetitors?.join("、") || "无"), "record-note"));
    const original = recordUrl(record.conversationUrl);
    if (original) detail.append(recordLink(original, "打开平台原对话 ↗"));
    card.append(detail);
  });
  return card;
}

function displayRecordCards(container, snapshotId, records = []) {
  // Keep expanded records and keyboard focus intact as progress logs arrive.
  if (container.dataset.snapshot !== snapshotId) {
    container.replaceChildren();
    container.dataset.snapshot = snapshotId;
  }
  if (!records.length) {
    container.replaceChildren(recordElement("div", "暂无采集记录", "empty-tip"));
    return;
  }
  container.querySelector(".empty-tip")?.remove();
  records.forEach((record, index) => {
    const signature = JSON.stringify(record);
    const existing = container.children[index];
    if (existing?.recordSignature === signature) return;
    const card = recordCard(record, index);
    card.recordSignature = signature;
    if (existing) { card.open = existing.open; existing.replaceWith(card); }
    else container.append(card);
  });
  while (container.children.length > records.length) container.lastElementChild.remove();
}
