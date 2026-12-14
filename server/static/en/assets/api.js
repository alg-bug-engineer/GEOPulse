window.BCL = (() => {
  function getToken() {
    return localStorage.getItem("bcl_token") || "";
  }

  function setToken(tok) {
    if (tok) localStorage.setItem("bcl_token", tok);
    else localStorage.removeItem("bcl_token");
  }

  function esc(str) {
    const span = document.createElement("span");
    span.textContent = str ?? "";
    return span.innerHTML;
  }

  function hostLabel(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return String(url || "");
    }
  }

  function formatTs(ts) {
    if (!ts) return "-";
    const d = new Date(ts * 1000);
    return d.toLocaleString("en-US", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  function toast(msg, isError = false) {
    let wrap = document.getElementById("bcl-toast-wrap");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "bcl-toast-wrap";
      wrap.className = "toast-container";
      document.body.appendChild(wrap);
    }
    const el = document.createElement("div");
    el.className = "toast" + (isError ? " is-err" : "");
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  async function api(path, opts = {}) {
    const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
    const token = getToken();
    if (token) headers.Authorization = "Bearer " + token;
    const res = await fetch(path, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error((window.serviceMessage ? window.serviceMessage(data.detail) : data.detail) || `Request failed (${res.status})`);
      err.status = res.status;
      err.requestId = res.headers.get("X-Request-ID");
      err.analysisState = res.headers.get("X-Analysis-State");
      throw err;
    }
    return data;
  }

  function highlightEntities(text, brand, competitors) {
    let html = esc(text || "");
    const terms = [];
    if (brand) terms.push({ name: brand, cls: "hl-brand" });
    for (const c of competitors || []) {
      if (c && c !== brand) terms.push({ name: c, cls: "hl-comp" });
    }
    terms.sort((a, b) => b.name.length - a.name.length);
    for (const item of terms) {
      const safe = esc(item.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (!safe) continue;
      html = html.replace(new RegExp(safe, "gi"), (m) => `<mark class="${item.cls}">${m}</mark>`);
    }
    return html;
  }

  function renderReviewHTML(reviewData) {
    if (!reviewData || !reviewData.value) return "";
    const val = reviewData.value;
    const entities = (val.entities || []).map((e) => `
      <div style="margin-bottom:8px;">
        <strong>${esc(e.name)}</strong>
        <span class="tag tag-accent" style="margin-left:6px;">${esc(e.label)}</span>
        ${e.quote ? `<div class="review-quote">${esc(e.quote)}</div>` : ""}
        ${e.reason ? `<div class="muted" style="font-size:12.5px;">${esc(e.reason)}</div>` : ""}
      </div>
    `).join("");

    const actions = (val.actions || []).map((a) => `
      <div style="margin-top:10px;padding-top:10px;border-top:1px dashed var(--line-strong);">
        <div style="font-weight:700;font-size:12.5px;">Action · ${esc(a.target)}</div>
        ${a.quote ? `<div class="review-quote">${esc(a.quote)}</div>` : ""}
        <div style="font-size:12.5px;color:var(--ink-2);">${esc(a.change)}</div>
        <div class="muted" style="font-size:12px;">Retest: ${esc(a.retest)}</div>
      </div>
    `).join("");

    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <strong style="font-size:13px;color:var(--accent);">Cloud AI attribution report</strong>
        <span class="tag tag-muted mono">${esc(reviewData.model || "doubao")}</span>
      </div>
      ${entities}
      ${actions || `<div class="muted" style="font-size:12.5px;">No changes suggested for this answer.</div>`}
    `;
  }

  function renderReplayCards(snap, opts = {}) {
    const allowDiagnose = Boolean(opts.allowDiagnose);
    const reviewsMap = snap.reviews || {};
    const records = snap.records || [];
    if (!records.length) {
      return `<div class="card-flat muted">No conversations available</div>`;
    }
    return records.map((r, i) => {
      const mentioned = r.eval?.mentioned;
      const rankText = mentioned ? (r.eval.rank === 1 ? "First appearance" : `Rank ${r.eval.rank || "-"} in the answer`) : "Not mentioned";
      const rankCls = mentioned ? (r.eval.rank === 1 ? "tag-accent" : "tag-comp") : "tag-danger";
      const sseTag = r.usedSSE ? `<span class="tag tag-accent">SSE capture</span>` : `<span class="tag tag-muted">DOM capture</span>`;
      const cites = (r.citations || []).filter(c => /^https?:\/\//i.test(c.url)).map((c) => {
        const label = c.title ? `${hostLabel(c.url)} · ${c.title}` : hostLabel(c.url);
        return `<a class="cite-pill" href="${esc(c.url).replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer" title="${esc(c.url).replace(/"/g, "&quot;")}">${esc(label)}</a>`;
      }).join("");
      const savedReview = reviewsMap[String(i)];

      return `
        <article class="replay-card" data-rec-idx="${i}">
          <div class="replay-head">
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <span class="tag tag-muted mono">#${i + 1}</span>
              <span class="tag tag-ink">${esc(r.platform)}</span>
              ${sseTag}
              <span class="tag ${rankCls}">${rankText}</span>
            </div>
            ${allowDiagnose ? `<button class="btn btn-outline btn-sm btn-ai-diagnose" data-idx="${i}">${savedReview ? "Analyze again" : "Analyze with AI"}</button>` : ""}
          </div>
          <div class="replay-body">
            <div class="chat-turn is-user">
              <div class="chat-avatar user">Q</div>
              <div class="chat-bubble user">${esc(r.prompt)}</div>
            </div>
            <div class="chat-turn">
              <div class="chat-avatar ai">AI</div>
              <div class="chat-bubble ai">${highlightEntities(r.answer, snap.brand, snap.competitors)}</div>
            </div>
          </div>
          ${cites ? `<div class="cite-bar"><span class="muted" style="font-size:11.5px;">Sources:</span>${cites}</div>` : ""}
          ${window.BCLAssessment?.detail(snap, r, i, allowDiagnose) || ""}
          <div class="review-panel ${savedReview ? "" : "hidden"}" id="ai-review-${i}">
            ${savedReview ? renderReviewHTML(savedReview) : ""}
          </div>
        </article>
      `;
    }).join("");
  }

  function renderTrendSVG(container, items) {
    if (!container) return;
    if (!items.length) {
      container.innerHTML = `<div class="muted" style="padding:28px 0;text-align:center;">Sync a run to see the visibility trend.</div>`;
      return;
    }
    const recent = items.slice(0, 10).reverse();
    const W = 440, H = 175, padL = 34, padR = 16, padT = 16, padB = 28;
    const cw = W - padL - padR, ch = H - padT - padB;
    const gx = (i) => recent.length === 1 ? padL + cw / 2 : padL + (i / (recent.length - 1)) * cw;
    const gy = (v) => padT + ch - (Math.min(100, Math.max(0, Number(v) || 0)) / 100) * ch;
    const mPts = recent.map((r, i) => `${gx(i)},${gy(r.mentionRate)}`).join(" ");
    const tPts = recent.map((r, i) => `${gx(i)},${gy(r.top1Rate)}`).join(" ");
    const grid = [0, 50, 100].map((v) => `
      <line x1="${padL}" y1="${gy(v)}" x2="${W - padR}" y2="${gy(v)}" stroke="#eaecf2" stroke-dasharray="3 3" />
      <text x="${padL - 6}" y="${gy(v) + 4}" text-anchor="end" font-size="10" fill="#889191">${v}%</text>
    `).join("");
    const mainColor = document.body.classList.contains("tc-console") ? "#0052d9" : "#4f6bff";
    const dots = recent.map((r, i) => `
      <circle cx="${gx(i)}" cy="${gy(r.mentionRate)}" r="4" fill="${mainColor}" />
      <circle cx="${gx(i)}" cy="${gy(r.top1Rate)}" r="3.5" fill="#181a1a" />
      <text x="${gx(i)}" y="${H - 7}" text-anchor="middle" font-size="9.5" fill="#626a6a">${esc((r.dateLabel || "").split(" ")[0])}</text>
    `).join("");

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
        ${grid}
        ${recent.length > 1 ? `<polyline fill="none" stroke="${mainColor}" stroke-width="2.2" points="${mPts}" />` : ""}
        ${recent.length > 1 ? `<polyline fill="none" stroke="#181a1a" stroke-width="1.8" stroke-dasharray="4 3" points="${tPts}" />` : ""}
        ${dots}
      </svg>
      <div style="display:flex;gap:16px;justify-content:center;font-size:11.5px;color:var(--muted);margin-top:4px;">
        <span><b style="color: ${mainColor};">●</b> Brand mention rate</span>
        <span><b style="color:#181a1a;">●</b> First appearance rate</span>
      </div>
    `;
  }

  function renderCompBars(container, snap) {
    if (!container) return;
    if (!snap) {
      container.innerHTML = `<div class="muted" style="padding:28px 0;text-align:center;">No competitor comparison data yet</div>`;
      return;
    }
    const barColor = document.body.classList.contains("tc-console") ? "#0052d9" : "#4f6bff";
    const compColor = document.body.classList.contains("tc-console") ? "#ed7b2f" : "#d97706";
    const bars = [
      { name: `${snap.brand} (your brand)`, count: snap.mentionCount || 0, color: barColor },
      ...Object.entries(snap.compCounts || {}).map(([name, count]) => ({ name, count, color: compColor }))
    ];
    const maxC = Math.max(1, ...bars.map((b) => b.count));
    container.innerHTML = bars.map((b) => `
      <div class="bar-row">
        <div class="bar-head"><span>${esc(b.name)}</span><span class="num muted">${b.count} mentions</span></div>
        <div class="bar-track"><div class="bar-fill" style="width: ${Math.round((b.count / maxC) * 100)}%;background: ${b.color};"></div></div>
      </div>
    `).join("");
  }

  return {
    getToken, setToken, esc, hostLabel, formatTs, toast, api,
    highlightEntities, renderReviewHTML, renderReplayCards, renderTrendSVG, renderCompBars
  };
})();
