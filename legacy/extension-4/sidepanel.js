const PLATFORMS = {
  doubao: { name: "豆包" },
  deepseek: { name: "DeepSeek" },
  yuanbao: { name: "腾讯元宝" },
  kimi: { name: "Kimi" },
  chatgpt: { name: "ChatGPT" },
  perplexity: { name: "Perplexity" }
};

const $ = (id) => document.getElementById(id);
let currentJobCache = null;
let historyCache = [];
let selectedHistoryId = null;

document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === target));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + target));
    if (target === "bi") renderBIDashboard();
  });
});

document.querySelectorAll('#plat-grid input[type="checkbox"]').forEach((cb) => {
  cb.addEventListener("change", () => {
    cb.closest(".plat-chip").classList.toggle("checked", cb.checked);
    if (cb.checked) checkSession(cb, true);
    updateSessionChecks();
  });
});

function getFormConfig() {
  const platforms = Array.from(document.querySelectorAll('#plat-grid input[type="checkbox"]:checked')).map((el) => el.value);
  return {
    platforms,
    brand: $("brand").value.trim(),
    competitors: $("competitors").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
    prompts: $("prompts").value.split("\n").map((s) => s.trim()).filter(Boolean),
    silentMode: $("opt-silent").checked,
    useNewChat: $("opt-new-chat").checked
  };
}

function applySavedConfig(cfg) {
  if (!cfg) { updateSessionChecks(); return; }
  if (cfg.brand) $("brand").value = cfg.brand;
  if (cfg.competitors?.length) $("competitors").value = cfg.competitors.join(", ");
  if (cfg.prompts?.length) $("prompts").value = cfg.prompts.join("\n");
  if (typeof cfg.silentMode === "boolean") $("opt-silent").checked = cfg.silentMode;
  if (typeof cfg.useNewChat === "boolean") $("opt-new-chat").checked = cfg.useNewChat;
  if (cfg.platforms?.length) {
    document.querySelectorAll('#plat-grid input[type="checkbox"]').forEach((cb) => {
      cb.checked = cfg.platforms.includes(cb.value);
      cb.closest(".plat-chip").classList.toggle("checked", cb.checked);
    });
  }
  updateSessionChecks();
}

function htmlText(value) {
  const span = document.createElement('span');
  span.textContent = value;
  return span.innerHTML;
}

function renderLiveJob(job) {
  currentJobCache = job;
  $("btn-resume").hidden = !job || job.running || job.completedSteps >= job.totalSteps;
  $("btn-copy-logs").disabled = !job?.logs?.length;
  const badge = $("status-badge");
  const btnStart = $("btn-start");
  const btnStop = $("btn-stop");

  if (!job) {
    badge.textContent = "网页巡检";
    badge.className = "badge";
    btnStart.style.display = "block";
    btnStop.style.display = "none";
    return;
  }

  if (job.running) {
    badge.textContent = `巡检进行中 (${job.completedSteps}/${job.totalSteps})`;
    badge.className = "badge running";
    btnStart.style.display = "none";
    btnStop.style.display = "block";
    $("status-bar").textContent = "巡检进行中，关闭侧栏后仍会继续。可在日志查看各平台进度。";
  } else {
    badge.textContent = "网页巡检";
    badge.className = "badge";
    btnStart.style.display = "block";
    btnStop.style.display = "none";
    $("status-bar").textContent = `上次任务已结束，成功采集 ${job.records.length}/${job.totalSteps} 条`;
  }

  $("parallel-pills").innerHTML = Object.entries(job.platformStatus || {})
    .map(([k, info]) => `<span class="p-pill ${info.cls}">${PLATFORMS[k]?.name || k}: ${htmlText(info.text)}</span>`)
    .join("");

  const logBox = $("log-box");
  logBox.innerHTML = (job.logs || [])
    .map((l) => {
      const cls = l.level === "ok" ? "log-ok" : l.level === "err" ? "log-err" : "log-info";
      return `<div class="log-row"><span class="log-time">[${l.time}]</span><span class="${cls}">${htmlText(l.msg)}</span></div>`;
    })
    .join("");
  logBox.scrollTop = logBox.scrollHeight;

  const records = job.records || [];
  const total = records.length;
  const hit = records.filter((r) => r.eval?.mentioned).length;
  const top1 = records.filter((r) => r.eval?.rank === 1).length;
  const links = records.reduce((s, r) => s + (r.citations || []).filter(c => recordUrl(c?.url || c)).length, 0);

  $("kpi-rate").textContent = total ? Math.round((hit / total) * 100) + "%" : "0%";
  $("kpi-top1").textContent = total ? Math.round((top1 / total) * 100) + "%" : "0%";
  $("kpi-links").textContent = String(links);
  $("btn-export-live").disabled = total === 0;
  displayRecordCards($("live-results"), job.id, records);
}

function renderTrendSVG(history) {
  const container = $("bi-trend-chart");
  if (!history.length) {
    container.innerHTML = '<div class="empty-tip">跑完至少 1 次巡检后，这里将自动生成每日趋势折线图</div>';
    return;
  }

  const recent = history.slice(0, 10).reverse();
  const W = 320, H = 135, padL = 26, padR = 12, padT = 14, padB = 24;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;

  const getX = (i) => recent.length === 1 ? padL + chartW / 2 : padL + (i / (recent.length - 1)) * chartW;
  const getY = (val) => padT + chartH - (val / 100) * chartH;

  const mentionPts = recent.map((r, i) => `${getX(i)},${getY(r.mentionRate)}`).join(" ");
  const top1Pts = recent.map((r, i) => `${getX(i)},${getY(r.top1Rate)}`).join(" ");

  const gridLines = [0, 50, 100].map((v) => {
    const y = getY(v);
    return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#e2e8f0" stroke-dasharray="3 3" />
            <text x="${padL - 4}" y="${y + 3}" text-anchor="end" font-size="9" fill="#94a3b8">${v}%</text>`;
  }).join("");

  const dots = recent.map((r, i) => {
    const x = getX(i);
    const shortDate = r.dateLabel.split(" ")[0];
    return `
      <circle cx="${x}" cy="${getY(r.mentionRate)}" r="3.5" fill="#4f46e5" />
      <circle cx="${x}" cy="${getY(r.top1Rate)}" r="3" fill="#10b981" />
      <text x="${x}" y="${H - 6}" text-anchor="middle" font-size="8.5" fill="#64748b">${shortDate}</text>
    `;
  }).join("");

  container.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
      ${gridLines}
      ${recent.length > 1 ? `<polyline fill="none" stroke="#4f46e5" stroke-width="2" points="${mentionPts}" />` : ""}
      ${recent.length > 1 ? `<polyline fill="none" stroke="#10b981" stroke-width="1.8" stroke-dasharray="4 2" points="${top1Pts}" />` : ""}
      ${dots}
    </svg>
    <div style="display:flex;gap:12px;justify-content:center;font-size:10px;color:#64748b;margin-top:4px;">
      <span><b style="color:#4f46e5;">●</b> 品牌提及率</span>
      <span><b style="color:#10b981;">●</b> 首位出场率 (Top 1)</span>
    </div>
  `;
}

function renderCompetitorBars(latest) {
  const wrap = $("bi-comp-bars");
  if (!latest) {
    $("bi-sov-badge").textContent = "SoV 0%";
    wrap.innerHTML = '<div class="empty-tip">暂无声量对比数据</div>';
    return;
  }

  $("bi-sov-badge").textContent = `声量份额 SoV ${latest.sov}%`;
  const items = [
    { name: latest.brand + " (我方)", count: latest.mentionCount, color: "#4f46e5" },
    ...Object.entries(latest.compCounts || {}).map(([name, count]) => ({ name, count, color: "#94a3b8" }))
  ];
  const maxVal = Math.max(1, ...items.map((x) => x.count));

  wrap.innerHTML = items
    .map((item) => {
      const pct = Math.round((item.count / maxVal) * 100);
      return `
        <div class="bar-row">
          <div class="bar-head">
            <span style="font-weight:600;color:#334155;">${htmlText(item.name)}</span>
            <span style="color:#64748b;">提及 ${item.count} 次</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${item.color};"></div></div>
        </div>`;
    })
    .join("");
}

function renderBIDashboard() {
  $("hist-count").textContent = String(historyCache.length);
  renderTrendSVG(historyCache);
  renderCompetitorBars(historyCache[0]);

  const listEl = $("bi-history-list");
  if (!historyCache.length) {
    listEl.innerHTML = '<div class="empty-tip">暂无历史巡检任务</div>';
    $("bi-detail-wrap").style.display = "none";
    return;
  }

  listEl.innerHTML = historyCache
    .map((item) => {
      const active = item.id === selectedHistoryId ? "selected" : "";
      return `
        <div class="hist-item ${active}" data-id="${item.id}">
          <div class="hist-top">
            <span style="font-weight:700;font-size:12px;">${htmlText(item.brand)} · ${htmlText(item.platforms.join("+"))}</span>
            <span style="font-size:10px;color:#64748b;">${item.dateLabel}</span>
          </div>
          <div>
            <span class="tag tag-ok">提及 ${item.mentionRate}%</span>
            <span class="tag tag-warn">首位 ${item.top1Rate}%</span>
            <span class="tag tag-muted">共 ${item.totalRecords} 条</span>
          </div>
          <div class="hist-actions">
            <button class="mini-btn btn-view" data-id="${item.id}">查看详情</button>
            <button class="mini-btn del btn-del" data-id="${item.id}">删除</button>
          </div>
        </div>`;
    })
    .join("");

  listEl.querySelectorAll(".btn-view, .hist-item").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.classList.contains("btn-del")) return;
      selectedHistoryId = el.dataset.id;
      const snap = historyCache.find((x) => x.id === selectedHistoryId);
      if (snap) {
        $("bi-detail-wrap").style.display = "block";
        $("bi-detail-title").textContent = `快照详情：${snap.dateLabel} (${snap.brand})`;
        displayRecordCards($("bi-detail-records"), snap.id, snap.records);
      }
      renderBIDashboard();
    });
  });

  listEl.querySelectorAll(".btn-del").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      chrome.runtime.sendMessage({ type: "DELETE_HISTORY", id: btn.dataset.id });
    });
  });
}

function exportCSV(records, filenamePrefix) {
  if (!records?.length) return;
  const headers = ["序号", "平台", "提示词", "采集方式", "是否提及", "品牌出场顺位", "排在之前的竞品", "情感极性", "出现竞品", "引用链接数", "引用URL列表", "回答摘要", "完整回答"];
  const rows = records.map((r, idx) => [
    idx + 1,
    r.platform,
    r.prompt,
    r.captureMethod === "selection" ? "手动摘录" : r.usedSSE ? "页面正文和流式回答" : "页面正文",
    r.eval.mentioned ? "是" : "否",
    r.eval.rank || "-",
    (r.eval.beforeCompetitors || []).join("|") || "-",
    r.eval.sentiment,
    (r.eval.hitCompetitors || []).join("|"),
    r.citations.length,
    r.citations.map((c) => c.url).join(" ; "),
    r.answer.replace(/\s+/g, " ").slice(0, 120),
    r.answer
  ]);

  const csv =
    "\uFEFF" +
    [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${filenamePrefix}-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

$("ext-version").textContent = "v" + chrome.runtime.getManifest().version;
$("btn-copy-logs").addEventListener("click", async () => {
  const job = currentJobCache;
  if (!job?.logs?.length) return;
  const lines = job.logs.map(entry => `[${entry.time}] [${entry.level}] ${entry.msg}`);
  if (job.omittedLogs) lines.unshift(`较早的 ${job.omittedLogs} 条日志已省略`);
  lines.unshift(`BrandCiteLab ${chrome.runtime.getManifest().version} · ${job.id} · 采集 ${job.records.length}/${job.totalSteps}`);
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    $("copy-log-status").textContent = "日志已复制";
  } catch {
    const range = document.createRange();
    range.selectNodeContents($("log-box"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    $("copy-log-status").textContent = "日志已选中，请按 Ctrl+C 或 ⌘C";
  }
});

$("btn-save-config").onclick = async () => {
  const config = getFormConfig();
  if (!config.brand || !config.prompts.length || !config.platforms.length) return;
  await chrome.storage.local.set({ savedConfig: config });
  $("status-bar").textContent = "默认题单已保存";
};
$("btn-resume").onclick = async () => {
  const { id: windowId } = await chrome.windows.getCurrent();
  const result = await chrome.runtime.sendMessage({ type: "RESUME_PATROL", windowId });
  if (!result?.ok) $("status-bar").textContent = result?.error || "补采启动失败";
};
$("btn-start").addEventListener("click", async () => {
  if ($("btn-start").disabled) return;
  updateSessionChecks();
  if ($("btn-start").disabled) return;
  const config = getFormConfig();
  if (!config.platforms.length || !config.brand || !config.prompts.length) {
    $("status-bar").textContent = "请至少勾选 1 个平台并填写品牌与提示词";
    return;
  }
  const { id: windowId } = await chrome.windows.getCurrent();
  chrome.runtime.sendMessage({ type: "START_PATROL", config, windowId }, (res) => {
    if (!res?.ok) $("status-bar").textContent = res?.error || "启动失败";
  });
});

$("btn-stop").addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "STOP_PATROL" });
});

$("btn-export-live").addEventListener("click", () => {
  exportCSV(currentJobCache?.records, "brandcitelab-live");
});

$("btn-export-hist").addEventListener("click", () => {
  const snap = historyCache.find((x) => x.id === selectedHistoryId);
  if (snap) exportCSV(snap.records, "brandcitelab-history");
});

$("schedule-select").addEventListener("change", (e) => {
  chrome.runtime.sendMessage({ type: "SET_SCHEDULE", intervalHours: Number(e.target.value) }, (res) => {
    if (res?.ok) $("status-bar").textContent = res.message;
  });
});

chrome.storage.local.get(["currentJob", "patrolHistory", "savedConfig"], (res) => {
  applySavedConfig(res.savedConfig);
  historyCache = res.patrolHistory || [];
  if ($("view-insights").classList.contains("active")) renderInsights();
  $("hist-count").textContent = String(historyCache.length);
  renderLiveJob(res.currentJob);
});

chrome.runtime.sendMessage({ type: "GET_SCHEDULE" }, (res) => {
  if (res?.ok && res.hours) $("schedule-select").value = String(res.hours);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.currentJob) renderLiveJob(changes.currentJob.newValue);
  if (changes.patrolHistory) {
    historyCache = changes.patrolHistory.newValue || [];
    if ($("view-insights").classList.contains("active")) renderInsights();
    $("hist-count").textContent = String(historyCache.length);
    if ($("view-bi").classList.contains("active")) renderBIDashboard();
  }
});
