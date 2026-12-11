const $ = (id) => document.getElementById(id);

let appDB = null;
let platformsMeta = {};
let loginStatusMap = {};
let activeSnapshotId = null;
let activeDrawerPrompt = "";
let activeCounterOutline = "";
const stageState = {};

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function getProj() {
  if (!appDB) return null;
  return appDB.projects.find((p) => p.id === appDB.activeProjectId) || appDB.projects[0];
}

function getCurrentSnap() {
  const proj = getProj();
  if (!proj || !proj.history?.length) return null;
  if (activeSnapshotId) {
    const found = proj.history.find((s) => s.id === activeSnapshotId);
    if (found) return found;
  }
  return proj.history[0];
}

async function persistDB() {
  if (appDB) await window.geoAPI.saveDB(appDB);
}

function escapeHtml(str) {
  return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
}

function highlightEntities(text, brand, competitors) {
  let html = escapeHtml(text);
  if (brand) html = html.replace(new RegExp(escapeRegExp(escapeHtml(brand)), "g"), `<span class="hl-brand">${escapeHtml(brand)}</span>`);
  (competitors || []).forEach((c) => {
    if (c && c !== brand) html = html.replace(new RegExp(escapeRegExp(escapeHtml(c)), "g"), `<span class="hl-comp">${escapeHtml(c)}</span>`);
  });
  return html;
}

function switchView(viewName) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + viewName));
  if (viewName === "matrix") renderMatrixView();
  if (viewName === "patrol") renderPatrolView();
  if (viewName === "radar") renderRadarView();
  if (viewName === "studio") renderStudioView();
  if (viewName === "assets") renderAssetsView();
}

document.querySelectorAll(".nav-btn").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));

function updateAIBrainBadge() {
  const hasKey = Boolean(appDB?.settings?.llmApiKey);
  $("ai-brain-status").textContent = hasKey ? "云端已连接" : "配置 ▸";
  $("ai-brain-status").style.color = hasKey ? "#4ade80" : "#a5b4fc";
  $("ai-brain-sub").textContent = hasKey
    ? `${appDB.settings.llmModel || "DeepSeek"} · 语义裁判运行中`
    : "智能本地引擎（点击接入云端 API）";
}

function renderProjectSelector() {
  $("project-select").innerHTML = appDB.projects
    .map((p) => `<option value="${p.id}" ${p.id === appDB.activeProjectId ? "selected" : ""}>${escapeHtml(p.name)}</option>`)
    .join("");
}

$("project-select").addEventListener("change", async (e) => {
  appDB.activeProjectId = e.target.value;
  activeSnapshotId = null;
  await persistDB();
  switchView(document.querySelector(".nav-btn.active")?.dataset.view || "matrix");
});

$("btn-del-proj").addEventListener("click", async () => {
  const res = await window.geoAPI.deleteProject(appDB.activeProjectId);
  if (!res.ok) return toast(res.error);
  appDB = res.db;
  activeSnapshotId = null;
  renderProjectSelector();
  renderMatrixView();
  toast("已删除当前项目");
});

function renderLoginSidebar() {
  const wrap = $("login-buttons-wrap");
  wrap.innerHTML = Object.entries(platformsMeta)
    .map(([key, meta]) => {
      const logged = Boolean(loginStatusMap[key]);
      return `<button class="login-btn ${logged ? "logged-in" : "logged-out"}" data-login="${key}">
        <span><span class="status-dot"></span>${meta.name}</span>
        <span style="font-size:10px;font-weight:700;">${logged ? "已登录" : "去登录"}</span>
      </button>`;
    })
    .join("");
  wrap.querySelectorAll(".login-btn").forEach((b) => b.addEventListener("click", () => window.geoAPI.openLoginWindow(b.dataset.login)));
  renderPatrolPlatformChips();
}

// ==================== 视图 1：全景攻防热力矩阵 ====================
function renderMatrixView() {
  const proj = getProj();
  if (!proj) return;
  const snap = getCurrentSnap();
  $("btn-dash-mobile").disabled = !snap;
  $("btn-dash-pc").disabled = !snap;

  if (!snap) {
    $("dash-score").textContent = "--";
    $("dash-headline").textContent = `[${proj.truthCard.brand}] 尚未进行 AI 推荐体检`;
    $("dash-brief").textContent = "可先点右上角「体验 7 天实战沙盒数据」秒看商业级全景攻防矩阵，或前往「无感巡检舞台」启动真实体检。";
    $("dash-mention").textContent = "0%";
    $("dash-top1").textContent = "0%";
    $("dash-cov").textContent = "0%";
    $("dash-warns").textContent = "0";
    $("matrix-container").innerHTML = '<div style="text-align:center;padding:34px;color:#94a3b8;">暂无矩阵数据。点击上方「体验 7 天实战沙盒数据」可立即预览完整 5 平台红黄绿攻防热力矩阵。</div>';
    $("dash-trend-svg").innerHTML = '<div style="text-align:center;padding:24px;color:#94a3b8;">暂无趋势数据</div>';
    $("dash-history-list").innerHTML = '<div style="text-align:center;padding:24px;color:#94a3b8;">暂无历史快照</div>';
    return;
  }

  $("dash-score").textContent = String(snap.healthScore ?? snap.mentionRate);
  $("dash-mention").textContent = snap.mentionRate + "%";
  $("dash-top1").textContent = snap.top1Rate + "%";
  $("dash-cov").textContent = (snap.avgCoverage ?? 0) + "%";
  $("dash-warns").textContent = String(snap.warningCount || 0);
  $("dash-headline").textContent = `老板晨报：${proj.truthCard.brand}（${snap.dateLabel} · ${snap.healthScore >= 70 ? "局部领先" : snap.healthScore >= 45 ? "攻防胶着" : "亟待占位"}）`;
  $("dash-brief").textContent = snap.morningBrief || `本次覆盖 ${snap.platforms.join("、")} 共 ${snap.totalRecords} 条问答样本。`;

  // 构建 提示词 × 平台 二维热力矩阵
  const allPlats = Object.values(platformsMeta).map((m) => m.name);
  const promptSet = Array.from(new Set((snap.records || []).map((r) => r.prompt)));
  const recLookup = new Map();
  (snap.records || []).forEach((r) => recLookup.set(r.prompt + "||" + r.platform, r));

  let tbl = `<table class="matrix"><thead><tr><th>监控提问词</th>${allPlats.map((p) => `<th>${p}</th>`).join("")}</tr></thead><tbody>`;
  promptSet.forEach((pr) => {
    tbl += `<tr><td>${escapeHtml(pr)}</td>`;
    allPlats.forEach((pName) => {
      const rec = recLookup.get(pr + "||" + pName);
      if (!rec) {
        tbl += `<td><span class="m-cell mc-none">未测</span></td>`;
      } else {
        const hasDiff = (rec.eval.factDiffs || []).length > 0;
        let cls = "mc-miss";
        let mainTxt = "未提及";
        let subTxt = `外链 ${rec.citations.length}`;
        if (hasDiff && rec.eval.mentioned) {
          cls = "mc-warn";
          mainTxt = `⚠ 偏差 #${rec.eval.rank}`;
          subTxt = "点此纠偏";
        } else if (rec.eval.mentioned && rec.eval.rank === 1) {
          cls = "mc-top1";
          mainTxt = "🟢 首推 #1";
          subTxt = `透传 ${rec.eval.sellingPointCoverage?.ratio ?? 0}%`;
        } else if (rec.eval.mentioned) {
          cls = "mc-mid";
          mainTxt = `🟡 第 ${rec.eval.rank} 位`;
          subTxt = `透传 ${rec.eval.sellingPointCoverage?.ratio ?? 0}%`;
        }
        const key = encodeURIComponent(pr + "||" + pName);
        tbl += `<td><span class="m-cell ${cls}" data-key="${key}"><span>${mainTxt}</span><span style="font-size:10px;font-weight:500;opacity:0.85;">${subTxt}</span></span></td>`;
      }
    });
    tbl += "</tr>";
  });
  tbl += "</tbody></table>";
  $("matrix-container").innerHTML = tbl;

  $("matrix-container").querySelectorAll(".m-cell[data-key]").forEach((cell) => {
    cell.addEventListener("click", () => {
      const [pr, pName] = decodeURIComponent(cell.dataset.key).split("||");
      const rec = recLookup.get(pr + "||" + pName);
      if (rec) openSemanticDrawer(rec, snap.brand, snap.competitors);
    });
  });

  // 趋势折线图
  const recent = (proj.history || []).slice(0, 10).reverse();
  const W = 380, H = 138, pL = 28, pR = 14, pT = 14, pB = 24;
  const cW = W - pL - pR, cH = H - pT - pB;
  const gx = (i) => (recent.length === 1 ? pL + cW / 2 : pL + (i / (recent.length - 1)) * cW);
  const gy = (v) => pT + cH - (v / 100) * cH;
  const mPts = recent.map((r, i) => `${gx(i)},${gy(r.mentionRate)}`).join(" ");
  const tPts = recent.map((r, i) => `${gx(i)},${gy(r.top1Rate)}`).join(" ");
  $("dash-trend-svg").innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;">
    <line x1="${pL}" y1="${gy(100)}" x2="${W - pR}" y2="${gy(100)}" stroke="#e2e8f0" stroke-dasharray="3 3"/>
    <line x1="${pL}" y1="${gy(50)}" x2="${W - pR}" y2="${gy(50)}" stroke="#e2e8f0" stroke-dasharray="3 3"/>
    <line x1="${pL}" y1="${gy(0)}" x2="${W - pR}" y2="${gy(0)}" stroke="#e2e8f0" stroke-dasharray="3 3"/>
    ${recent.length > 1 ? `<polyline fill="none" stroke="#4f46e5" stroke-width="2.4" points="${mPts}"/>` : ""}
    ${recent.length > 1 ? `<polyline fill="none" stroke="#10b981" stroke-width="1.8" stroke-dasharray="4 2" points="${tPts}"/>` : ""}
    ${recent.map((r, i) => `<circle cx="${gx(i)}" cy="${gy(r.mentionRate)}" r="3.5" fill="#4f46e5"/><text x="${gx(i)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#64748b">${r.dateLabel.split(" ")[0]}</text>`).join("")}
  </svg>`;

  // 历史快照切换
  $("dash-history-list").innerHTML = (proj.history || []).slice(0, 6).map((s) => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid ${s.id === snap.id ? "#4f46e5" : "#e2e8f0"};background:${s.id === snap.id ? "#eef2ff" : "#fff"};border-radius:9px;margin-bottom:6px;cursor:pointer;" class="hist-pick" data-id="${s.id}">
      <div>
        <div style="font-weight:700;font-size:12px;">${s.dateLabel} <span class="tag tag-purple">健康 ${s.healthScore}分</span></div>
        <div style="font-size:11px;color:#64748b;margin-top:2px;">提及 ${s.mentionRate}% · 首位 ${s.top1Rate}% · 样本 ${s.totalRecords} 条</div>
      </div>
      <span style="font-size:11px;color:#4f46e5;font-weight:700;">${s.id === snap.id ? "当前查看" : "切换 ▸"}</span>
    </div>`).join("");

  $("dash-history-list").querySelectorAll(".hist-pick").forEach((el) => {
    el.addEventListener("click", () => { activeSnapshotId = el.dataset.id; renderMatrixView(); });
  });
}

// 右侧滑出 AI 语义诊断抽屉
function openSemanticDrawer(rec, brand, competitors) {
  activeDrawerPrompt = rec.prompt;
  $("drawer-title").textContent = `[${rec.platform}] ${rec.prompt}`;
  $("drawer-sub").textContent = `${rec.eval.judgedByLLM ? "🧠 AI 语义裁判评估" : "本地规则评估"} · 采集于 ${new Date(rec.timestamp).toLocaleString("zh-CN")}`;

  const cov = rec.eval.sellingPointCoverage || { hit: [], missed: [], ratio: 0 };
  const diffsHtml = (rec.eval.factDiffs || []).length
    ? rec.eval.factDiffs.map((d) => `<div class="diff-box"><div style="color:#9a3412;font-weight:700;">⚠ 发现事实偏差：${escapeHtml(d.aiClaim)}</div><div style="color:#166534;margin-top:4px;">✔ 官方事实卡：${escapeHtml(d.officialFact)}</div></div>`).join("")
    : '<div style="background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;padding:9px 12px;border-radius:9px;font-size:12px;margin-bottom:10px;">✔ 未检测到明显的事实错误或负面幻觉。</div>';

  const citesHtml = (rec.citations || []).length
    ? rec.citations.map((c, i) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:6px;gap:8px;">
        <a href="#" class="open-url" data-url="${escapeHtml(c.url)}" style="font-size:12px;color:#4338ca;text-decoration:none;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${i + 1}. ${escapeHtml(c.title || c.url)}</a>
        <button class="btn btn-violet btn-quick-dec" data-url="${escapeHtml(c.url)}" data-title="${escapeHtml(c.title || c.url)}" style="padding:4px 9px;font-size:11px;white-space:nowrap;">AI 拆解赢因</button>
      </div>`).join("")
    : '<div style="color:#94a3b8;font-size:12px;">本次回答未捕获外部参考链接</div>';

  $("drawer-body").innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;">
        <div style="font-size:11px;color:#64748b;">真实推荐态度</div>
        <div style="font-size:16px;font-weight:800;margin-top:3px;color:${rec.eval.mentioned ? "#4f46e5" : "#dc2626"};">${escapeHtml(rec.eval.attitude || "未提及")}</div>
      </div>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px;">
        <div style="font-size:11px;color:#64748b;">核心卖点透传率</div>
        <div style="font-size:16px;font-weight:800;margin-top:3px;color:#059669;">${cov.ratio}%</div>
      </div>
    </div>
    <div style="background:#eef2ff;border-radius:9px;padding:10px 12px;font-size:12px;color:#312e81;margin-bottom:12px;line-height:1.5;">
      <b>裁判点评：</b>${escapeHtml(rec.eval.judgeReason || "")}
      ${cov.missed?.length ? `<div style="margin-top:4px;color:#b45309;">漏传达卖点：${cov.missed.join("、")}</div>` : ""}
    </div>
    ${diffsHtml}
    <div style="font-weight:700;font-size:12px;color:#475569;margin-top:10px;">AI 回答原文（绿标=我方，黄标=竞品）</div>
    <div class="answer-full">${highlightEntities(rec.answer, brand, competitors)}</div>
    <div style="font-weight:700;font-size:12px;color:#475569;margin-bottom:6px;">参考来源链接（可直接触发 AI 拆解）</div>
    ${citesHtml}
  `;

  $("drawer-body").querySelectorAll(".open-url").forEach((a) => {
    a.addEventListener("click", (e) => { e.preventDefault(); window.geoAPI.openExternal(a.dataset.url); });
  });
  $("drawer-body").querySelectorAll(".btn-quick-dec").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("detail-drawer").classList.remove("open");
      switchView("radar");
      triggerDeconstruct(btn.dataset.url, btn.dataset.title);
    });
  });
  $("detail-drawer").classList.add("open");
}

$("drawer-close").addEventListener("click", () => $("detail-drawer").classList.remove("open"));
$("drawer-counter-btn").addEventListener("click", () => {
  $("detail-drawer").classList.remove("open");
  $("feed-prompt").value = activeDrawerPrompt;
  switchView("studio");
});

$("btn-load-sandbox").addEventListener("click", async () => {
  const res = await window.geoAPI.loadSandboxData();
  if (res.ok) {
    appDB = res.db;
    activeSnapshotId = null;
    renderProjectSelector();
    renderMatrixView();
    toast("已加载 7 天实战沙盒数据！点击矩阵任意格子体验 AI 语义诊断");
  }
});

$("btn-dash-mobile").addEventListener("click", () => {
  const snap = getCurrentSnap();
  if (snap) window.geoAPI.exportReport({ snapshot: snap, mode: "mobile-poster", orgName: appDB.settings.whiteLabelOrg });
});
$("btn-dash-pc").addEventListener("click", () => {
  const snap = getCurrentSnap();
  if (snap) window.geoAPI.exportReport({ snapshot: snap, mode: "white-label", orgName: appDB.settings.whiteLabelOrg });
});

// ==================== 视图 2：无感巡检舞台 ====================
function renderPatrolPlatformChips() {
  const proj = getProj();
  const row = $("plat-row");
  if (!proj || !row) return;
  row.innerHTML = Object.entries(platformsMeta)
    .map(([key, meta]) => {
      const checked = (proj.platforms || []).includes(key);
      const logged = Boolean(loginStatusMap[key]);
      const cls = checked ? (logged ? "checked" : "need-login") : "";
      return `<label class="plat-chip ${cls}">
        <div><input type="checkbox" value="${key}" ${checked ? "checked" : ""} /> ${meta.name}</div>
        <span style="font-size:10px;color:${logged ? "#166534" : "#b45309"};">${logged ? "● 已登录" : "○ 未登录"}</span>
      </label>`;
    })
    .join("");
  row.querySelectorAll("input").forEach((cb) => {
    cb.addEventListener("change", () => {
      proj.platforms = Array.from(row.querySelectorAll("input:checked")).map((x) => x.value);
      persistDB();
      renderPatrolPlatformChips();
      renderStageCards();
    });
  });
}

function renderStageCards() {
  const proj = getProj();
  const box = $("stage-cards");
  if (!proj || !box) return;
  box.innerHTML = Object.entries(platformsMeta)
    .map(([key, meta]) => {
      const st = stageState[key] || { status: "idle", progress: 0, text: (proj.platforms || []).includes(key) ? "已勾选 · 待命" : "未参与本次" };
      const cls = st.status === "running" ? "active-run" : st.status === "done" ? "done-run" : "";
      return `<div class="stage-card ${cls}">
        <div style="display:flex;justify-content:space-between;font-weight:700;font-size:12px;">
          <span>${meta.name}</span>
          <span style="color:#4f46e5;">${st.progress}%</span>
        </div>
        <div class="prog-track"><div class="prog-fill" style="width:${st.progress}%"></div></div>
        <div style="font-size:11px;color:#64748b;">${escapeHtml(st.text)}</div>
      </div>`;
    })
    .join("");
}

function renderPatrolView() {
  const proj = getProj();
  if (!proj) return;
  renderPatrolPlatformChips();
  renderStageCards();
  $("prompts").value = (proj.prompts || []).join("\n");
  $("opt-hide").checked = appDB.settings.hideWorker !== false;
  $("schedule-select").value = String(appDB.settings.scheduleHours || 0);
}

$("btn-toggle-debug").addEventListener("click", () => {
  const d = $("debug-drawer");
  d.style.display = d.style.display === "none" ? "block" : "none";
});
$("prompts").addEventListener("change", () => {
  const proj = getProj();
  proj.prompts = $("prompts").value.split("\n").map((s) => s.trim()).filter(Boolean);
  persistDB();
});
$("opt-hide").addEventListener("change", () => { appDB.settings.hideWorker = $("opt-hide").checked; persistDB(); });
$("schedule-select").addEventListener("change", () => {
  appDB.settings.scheduleHours = Number($("schedule-select").value) || 0;
  persistDB();
  toast(appDB.settings.scheduleHours > 0 ? `已开启每 ${appDB.settings.scheduleHours} 小时无人值守巡检` : "已关闭定时任务");
});
$("btn-start").addEventListener("click", async () => {
  const proj = getProj();
  proj.prompts = $("prompts").value.split("\n").map((s) => s.trim()).filter(Boolean);
  await persistDB();
  Object.keys(stageState).forEach((k) => delete stageState[k]);
  renderStageCards();
  const res = await window.geoAPI.startPatrol({ projectId: proj.id, hideWorker: $("opt-hide").checked });
  if (!res.ok) toast(res.error);
});
$("btn-stop").addEventListener("click", () => window.geoAPI.stopPatrol());

// ==================== 视图 3：对手爆文静默抓取与 AI 拆解 ====================
function renderRadarView() {
  const proj = getProj();
  const snap = getCurrentSnap();
  if (!snap) {
    $("radar-domains").innerHTML = '<div style="color:#94a3b8;padding:14px;">暂无数据，可先加载沙盒数据或执行巡检</div>';
    $("radar-gaps").innerHTML = '<div style="color:#94a3b8;padding:14px;">暂无缺口词</div>';
    $("radar-articles").innerHTML = '<div style="color:#94a3b8;padding:14px;">暂无对手引用文</div>';
    return;
  }

  const domains = Object.entries(snap.domainCounts || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const maxD = Math.max(1, ...domains.map((d) => d[1]));
  $("radar-domains").innerHTML = domains
    .map(([h, c]) => `<div style="margin-bottom:8px;"><div style="display:flex;justify-content:space-between;font-size:12px;"><span>${h}</span><b>${c} 次引用</b></div><div class="bar-track"><div class="bar-fill" style="width:${Math.round((c / maxD) * 100)}%"></div></div></div>`)
    .join("");

  const gaps = (snap.records || []).filter((r) => !r.eval.mentioned || r.eval.rank > 1);
  $("radar-gaps").innerHTML = gaps.slice(0, 6)
    .map((r) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:6px;">
      <div><div style="font-weight:700;font-size:12px;">[${r.platform}] ${escapeHtml(r.prompt)}</div><div style="font-size:11px;color:#b91c1c;">${r.eval.attitude || "未提及"}</div></div>
      <button class="btn btn-primary btn-gap-go" data-prompt="${escapeHtml(r.prompt)}" style="padding:4px 10px;font-size:11px;">去写反击稿</button>
    </div>`)
    .join("");
  $("radar-gaps").querySelectorAll(".btn-gap-go").forEach((b) => {
    b.addEventListener("click", () => { $("feed-prompt").value = b.dataset.prompt; activeCounterOutline = ""; switchView("studio"); });
  });

  const urlMap = new Map();
  (snap.records || []).forEach((r) => {
    (r.citations || []).forEach((c) => {
      const prev = urlMap.get(c.url) || { title: c.title, url: c.url, count: 0 };
      prev.count += 1;
      urlMap.set(c.url, prev);
    });
  });
  const topArts = Array.from(urlMap.values()).sort((a, b) => b.count - a.count).slice(0, 12);
  const cache = proj.deconstructedArticles || {};

  $("radar-articles").innerHTML = topArts.map((a) => {
    const dec = cache[a.url];
    return `<div style="border:1px solid #e2e8f0;border-radius:11px;padding:12px;margin-bottom:10px;background:#fff;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
        <div style="min-width:0;flex:1;">
          <div style="font-weight:700;font-size:13px;"><span class="tag tag-purple">被引用 ${a.count} 次</span>${escapeHtml(a.title || a.url)}</div>
          <div style="font-size:11px;color:#64748b;margin-top:3px;word-break:break-all;">${escapeHtml(a.url)}</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button class="btn btn-outline btn-open-art" data-url="${escapeHtml(a.url)}" style="padding:5px 10px;font-size:11.5px;">看原文</button>
          <button class="btn btn-violet btn-dec-art" data-url="${escapeHtml(a.url)}" data-title="${escapeHtml(a.title || a.url)}" style="padding:5px 11px;font-size:11.5px;">${dec ? "重新拆解" : "🧠 AI 拆解赢因"}</button>
        </div>
      </div>
      ${dec ? `<div style="margin-top:10px;padding-top:10px;border-top:1px dashed #cbd5e1;display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:12px;">
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:9px;">
          <b style="color:#166534;">为什么 AI 优先引用了它？</b>
          <div style="color:#15803d;margin-top:4px;line-height:1.5;">${dec.winReasons.map((x) => "• " + escapeHtml(x)).join("<br/>")}</div>
        </div>
        <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:9px;">
          <b style="color:#92400e;">对手弱点与反超切入点</b>
          <div style="color:#b45309;margin-top:4px;line-height:1.5;">${dec.weaknesses.map((x) => "• " + escapeHtml(x)).join("<br/>")}</div>
          <button class="btn btn-primary btn-use-outline" data-outline="${escapeHtml(dec.skeletonOutline)}" style="margin-top:8px;padding:4px 10px;font-size:11px;">✨ 按此骨架生成反超稿</button>
        </div>
      </div>` : ""}
    </div>`;
  }).join("");

  $("radar-articles").querySelectorAll(".btn-open-art").forEach((b) => b.addEventListener("click", () => window.geoAPI.openExternal(b.dataset.url)));
  $("radar-articles").querySelectorAll(".btn-dec-art").forEach((b) => b.addEventListener("click", () => triggerDeconstruct(b.dataset.url, b.dataset.title)));
  $("radar-articles").querySelectorAll(".btn-use-outline").forEach((b) => {
    b.addEventListener("click", () => {
      activeCounterOutline = b.dataset.outline;
      switchView("studio");
      toast("已载入对手反超骨架，点击「生成卡位稿」直接生成反超文章");
    });
  });
}

async function triggerDeconstruct(url, title) {
  toast("正在后台隐身抓取对手正文并进行 AI 拆解...");
  const proj = getProj();
  const res = await window.geoAPI.fetchAndDeconstructArticle({ url, title, truthCard: proj.truthCard });
  if (res.ok && res.analysis) {
    proj.deconstructedArticles = proj.deconstructedArticles || {};
    proj.deconstructedArticles[url] = res.analysis;
    await persistDB();
    renderRadarView();
    toast(`拆解完成（${res.usedLLM ? "云端AI深度拆解" : "本地结构分析"}）`);
  }
}

// ==================== 视图 4：喂料工坊与发前体检 ====================
function renderStudioView() {
  const proj = getProj();
  if (!proj) return;
  if (!$("feed-prompt").value && proj.prompts.length) $("feed-prompt").value = proj.prompts[0];
  const cb = $("counter-banner");
  if (activeCounterOutline) {
    cb.style.display = "block";
    cb.textContent = "已挂载对手反超骨架：" + activeCounterOutline;
  } else {
    cb.style.display = "none";
  }

  const pubs = proj.publishedArticles || [];
  $("pub-list").innerHTML = pubs.length
    ? pubs.map((a) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:6px;">
        <div style="min-width:0;flex:1;"><div style="font-weight:700;font-size:12px;">[${escapeHtml(a.platform)}] ${escapeHtml(a.title)}</div><div style="font-size:11px;color:#64748b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(a.url)}</div></div>
        <div style="display:flex;gap:6px;align-items:center;">${a.status === "cited" ? `<span class="tag tag-ok">✅ 已命中 (${a.hitCount}次)</span>` : '<span class="tag tag-muted">等待巡检</span>'}<button class="btn btn-outline btn-del-pub" data-id="${a.id}" style="padding:3px 7px;font-size:11px;color:#dc2626;">删</button></div>
      </div>`).join("")
    : '<div style="color:#94a3b8;font-size:12px;">发布后把文章 URL 登记在此，下次巡检自动验证 AI 是否已引用你的文章。</div>';

  $("pub-list").querySelectorAll(".btn-del-pub").forEach((b) => {
    b.addEventListener("click", async () => {
      proj.publishedArticles = proj.publishedArticles.filter((x) => x.id !== b.dataset.id);
      await persistDB();
      renderStudioView();
    });
  });
}

$("btn-gen-feed").addEventListener("click", async () => {
  const prompt = $("feed-prompt").value.trim();
  if (!prompt) return toast("请输入目标提问词");
  $("btn-gen-feed").disabled = true;
  $("btn-gen-feed").textContent = "生成中...";
  const res = await window.geoAPI.generateFeedingDraft({
    truthCard: getProj().truthCard,
    targetPrompt: prompt,
    channel: $("feed-channel").value,
    counterOutline: activeCounterOutline
  });
  $("btn-gen-feed").disabled = false;
  $("btn-gen-feed").textContent = "生成卡位稿";
  if (!res.ok) return toast(res.error);
  $("feed-output").value = res.content;
  toast(`已生成（${res.usedLLM ? "云端AI定制" : "本地事实卡引擎"}），可点右侧「发前 GEO 体检打分」`);
});

$("btn-audit-draft").addEventListener("click", async () => {
  const draftText = $("feed-output").value.trim();
  if (!draftText) return toast("请先生成或粘贴草稿");
  const res = await window.geoAPI.auditDraftGeo({ draftText, truthCard: getProj().truthCard, rewrite: false });
  if (!res.ok) return toast(res.error);
  $("btn-polish-draft").style.display = "inline-block";
  $("audit-result-box").innerHTML = `
    <div style="display:flex;align-items:center;gap:14px;margin-bottom:10px;">
      <div style="font-size:32px;font-weight:900;color:${res.score >= 80 ? "#059669" : res.score >= 55 ? "#d97706" : "#dc2626"};">${res.score}<span style="font-size:13px;">分</span></div>
      <div style="flex:1;display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        ${res.dimensions.map((d) => `<div style="font-size:11px;"><span>${d.name}: <b>${d.val}/${d.max}</b></span><div class="bar-track"><div class="bar-fill" style="width:${Math.round((d.val / d.max) * 100)}%"></div></div></div>`).join("")}
      </div>
    </div>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px;font-size:12px;line-height:1.55;">
      ${res.issues.map((x) => "• " + escapeHtml(x)).join("<br/>")}
    </div>
  `;
});

$("btn-polish-draft").addEventListener("click", async () => {
  const draftText = $("feed-output").value.trim();
  if (!draftText) return;
  $("btn-polish-draft").disabled = true;
  $("btn-polish-draft").textContent = "润色中...";
  const res = await window.geoAPI.auditDraftGeo({ draftText, truthCard: getProj().truthCard, rewrite: true });
  $("btn-polish-draft").disabled = false;
  $("btn-polish-draft").textContent = "✨ 一键按 RAG 偏好润色";
  if (res.ok && res.rewritten) {
    $("feed-output").value = res.rewritten;
    toast("已按 RAG 切片偏好重构完成，可重新打分验收！");
  }
});

$("btn-copy-feed").addEventListener("click", () => {
  const ta = $("feed-output");
  if (!ta.value) return;
  ta.select();
  document.execCommand("copy");
  toast("已复制到剪贴板");
});

$("btn-add-pub").addEventListener("click", async () => {
  const url = $("pub-url").value.trim();
  if (!url) return toast("请输入已发布的文章链接");
  const proj = getProj();
  proj.publishedArticles = proj.publishedArticles || [];
  proj.publishedArticles.unshift({ id: "pub_" + Date.now(), platform: $("pub-platform").value, title: $("pub-title").value.trim() || "喂料文章", url, status: "pending", hitCount: 0 });
  $("pub-title").value = "";
  $("pub-url").value = "";
  await persistDB();
  renderStudioView();
  toast("已登记追踪");
});

// ==================== 视图 5：事实卡与词库 ====================
function renderAssetsView() {
  const proj = getProj();
  const tc = proj.truthCard;
  $("tc-brand").value = tc.brand || "";
  $("tc-city").value = tc.city || "";
  $("tc-product").value = tc.product || "";
  $("tc-models").value = tc.models || "";
  $("tc-price").value = tc.priceRange || "";
  $("tc-address").value = tc.address || "";
  $("tc-competitors").value = (tc.competitors || []).join(", ");
  $("tc-points").value = tc.coreSellingPoints || "";

  const sugs = proj.discoveredSuggestions || [];
  $("discovered-sugs").innerHTML = sugs.length
    ? sugs.map((s) => `<span class="sug-chip" data-text="${escapeHtml(s)}">+ ${escapeHtml(s)}</span>`).join("")
    : '<div style="color:#94a3b8;font-size:12px;">执行巡检后会自动扒取 AI 底部“猜你想问”。</div>';
  $("discovered-sugs").querySelectorAll(".sug-chip").forEach((c) => c.addEventListener("click", () => addPrompt(c.dataset.text)));
}

function addPrompt(txt) {
  const proj = getProj();
  if (!proj.prompts.includes(txt)) { proj.prompts.push(txt); persistDB(); toast("已加入监控词库：" + txt); }
  else toast("该词已在词库中");
}

function saveTruthForm() {
  const proj = getProj();
  proj.truthCard = {
    brand: $("tc-brand").value.trim(),
    city: $("tc-city").value.trim(),
    product: $("tc-product").value.trim(),
    models: $("tc-models").value.trim(),
    priceRange: $("tc-price").value.trim(),
    address: $("tc-address").value.trim(),
    competitors: $("tc-competitors").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
    coreSellingPoints: $("tc-points").value.trim()
  };
  persistDB();
}
$("btn-save-assets").addEventListener("click", () => { saveTruthForm(); toast("事实卡已保存"); });
$("btn-gen-funnel").addEventListener("click", async () => {
  saveTruthForm();
  const res = await window.geoAPI.expandPrompts({ mode: "funnel", truthCard: getProj().truthCard });
  if (res.ok && res.funnel) {
    $("funnel-chips").innerHTML = res.funnel.map((f) => `<span class="sug-chip" data-text="${escapeHtml(f.text)}">[${f.stage}] + ${escapeHtml(f.text)}</span>`).join("");
    $("funnel-chips").querySelectorAll(".sug-chip").forEach((c) => c.addEventListener("click", () => addPrompt(c.dataset.text)));
  }
});
$("btn-convert-wechat").addEventListener("click", async () => {
  saveTruthForm();
  const raw = $("wechat-raw").value.trim();
  if (!raw) return toast("请先粘入客户微信提问");
  const res = await window.geoAPI.expandPrompts({ mode: "wechat", truthCard: getProj().truthCard, rawCustomerText: raw });
  if (!res.ok) return toast(res.error);
  res.prompts.forEach((p) => addPrompt(p));
});

// ==================== 30 秒 AI 建档弹窗 & AI 大脑配置弹窗 ====================
$("btn-ai-onboard").addEventListener("click", () => $("onboard-modal").classList.add("open"));
$("onboard-close").addEventListener("click", () => $("onboard-modal").classList.remove("open"));
$("btn-onboard-demo-fill").addEventListener("click", () => {
  $("onboard-input").value = "我在山东邹平县开了家九圆轮椅实体店，主卖399-2800元的超轻铝合金折叠轮椅和锂电代步轮椅，核心优势是全县免费送货上门试坐、2小时本地上门售后维修、终身免费调刹车充气。";
});
$("btn-onboard-submit").addEventListener("click", async () => {
  const rawIntro = $("onboard-input").value.trim();
  if (!rawIntro) return toast("请先写两句门店介绍");
  $("btn-onboard-submit").disabled = true;
  $("btn-onboard-submit").textContent = "AI 拆解建档中...";
  const res = await window.geoAPI.aiOnboardParse({ rawIntro });
  $("btn-onboard-submit").disabled = false;
  $("btn-onboard-submit").textContent = "AI 自动解析并建档";
  if (!res.ok) return toast(res.error);

  const d = res.data;
  const created = await window.geoAPI.createProject(d.projectName || d.brand);
  if (created.ok) {
    appDB = created.db;
    const p = getProj();
    p.truthCard = {
      brand: d.brand,
      city: d.city,
      product: d.product,
      models: d.models,
      priceRange: d.priceRange,
      address: d.address,
      coreSellingPoints: d.coreSellingPoints,
      competitors: d.competitors || []
    };
    p.prompts = d.prompts || p.prompts;
    appDB.hasOnboarded = true;
    await persistDB();
    $("onboard-modal").classList.remove("open");
    renderProjectSelector();
    switchView("assets");
    toast(`已为「${d.brand}」自动生成事实卡与 ${p.prompts.length} 条监控词！`);
  }
});

$("btn-open-ai-modal").addEventListener("click", () => {
  $("set-org").value = appDB.settings.whiteLabelOrg || "";
  $("set-api-url").value = appDB.settings.llmApiUrl || "";
  $("set-api-model").value = appDB.settings.llmModel || "";
  $("set-api-key").value = appDB.settings.llmApiKey || "";
  $("set-use-judge").checked = appDB.settings.useLLMJudge !== false;
  $("ai-modal").classList.add("open");
});
$("ai-close").addEventListener("click", () => $("ai-modal").classList.remove("open"));
document.querySelectorAll(".btn-preset").forEach((b) => {
  b.addEventListener("click", () => {
    $("set-api-url").value = b.dataset.url;
    $("set-api-model").value = b.dataset.model;
    toast("已切换至 " + b.textContent + " 预设");
  });
});
$("btn-save-ai").addEventListener("click", async () => {
  appDB.settings.whiteLabelOrg = $("set-org").value.trim();
  appDB.settings.llmApiUrl = $("set-api-url").value.trim();
  appDB.settings.llmModel = $("set-api-model").value.trim();
  appDB.settings.llmApiKey = $("set-api-key").value.trim();
  appDB.settings.useLLMJudge = $("set-use-judge").checked;
  await persistDB();
  updateAIBrainBadge();
  $("ai-modal").classList.remove("open");
  toast("AI 增长大脑配置已保存");
});

// ==================== 主进程事件订阅 ====================
$("btn-refresh-login").addEventListener("click", async () => {
  loginStatusMap = await window.geoAPI.getLoginStatus();
  renderLoginSidebar();
  toast("已刷新登录态");
});
window.geoAPI.onLoginStatus((st) => { loginStatusMap = st; renderLoginSidebar(); });
window.geoAPI.onLog(({ time, msg, level }) => {
  const box = $("log-box");
  const cls = level === "ok" ? "log-ok" : level === "err" ? "log-err" : "log-info";
  const row = document.createElement("div");
  row.innerHTML = `<span style="color:#64748b;">[${time}]</span> <span class="${cls}">${escapeHtml(msg)}</span>`;
  box.appendChild(row);
  box.scrollTop = box.scrollHeight;
});
window.geoAPI.onWorkerStatus(({ platformKey, status, progress, text }) => {
  stageState[platformKey] = { status, progress: progress || 0, text };
  renderStageCards();
});
window.geoAPI.onStarted(() => {
  $("btn-start").style.display = "none";
  $("btn-stop").style.display = "inline-block";
});
window.geoAPI.onFinished(async () => {
  $("btn-start").style.display = "inline-block";
  $("btn-stop").style.display = "none";
  const data = await window.geoAPI.getInitData();
  appDB = data.db;
  activeSnapshotId = null;
  toast("巡检完成！已更新全景攻防热力矩阵与老板晨报");
  switchView("matrix");
});

window.geoAPI.getInitData().then((data) => {
  appDB = data.db;
  platformsMeta = data.platformsMeta || {};
  loginStatusMap = data.loginStatus || {};
  renderProjectSelector();
  renderLoginSidebar();
  updateAIBrainBadge();
  renderMatrixView();
});