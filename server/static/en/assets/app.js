(() => {
  const state = {
    me: null,
    brands: [],
    snapshots: [],
    actions: [],
    shares: [],
    creditLogs: [],
    selectedBrandId: null,
    editingPrompts: [],
    selectedSnapId: null,
    selectedSnapDetail: null,
    actionFilter: "all",
    globalBrand: "",
    searchQuery: ""
  };

  const $ = (id) => document.getElementById(id);

  const VIEW_TITLES = {
    overview: "Overview",
    brands: "Brands & prompts",
    runs: "Runs & chat replays",
    playbook: "GEO playbook",
    shares: "Shared reports",
    settings: "Account & extension"
  };

  const VIEW_DESCS = {
    overview: "Review unprompted mentions, recommendations, brand identity and citation evidence by prompt type.",
    brands: "Manage brands, competitors and prompts across six buying stages.",
    runs: "Review original answers, cited sources and attribution for each run.",
    playbook: "Track recommended changes and follow-up checks.",
    shares: "Manage read-only reports and revoke access at any time.",
    settings: "Connect the Chrome extension and review your plan, expiration date and AI credits."
  };

  let currentView = "overview";

  function switchView(name) {
    if (!VIEW_TITLES[name]) return;
    currentView = name;
    document.querySelectorAll(".nav-item[data-view]").forEach((el) => el.classList.toggle("active", el.dataset.view === name));
    document.querySelectorAll(".tc-tab[data-view]").forEach((el) => el.classList.toggle("active", el.dataset.view === name));
    document.querySelectorAll(".view-pane").forEach((el) => el.classList.toggle("active", el.id === "view-" + name));
    if ($("topbar-title")) $("topbar-title").textContent = VIEW_TITLES[name] || name;
    if ($("page-desc")) $("page-desc").textContent = VIEW_DESCS[name] || "";
    if (name === "shares") loadShares();
    if (name === "settings") {
      loadCreditLogs();
      loadBillingStatus();
    }
    if (name === "playbook") loadActions();
  }

  function renderOnboarding() {
    const card = $("ob-card");
    if (!card) return;
    const s1 = state.brands.length > 0;
    const s3 = state.snapshots.length > 0;
    const s2 = localStorage.getItem("bcl_ext_bound") === "1" || s3;
    const steps = [
      { el: $("ob-step-1"), done: s1 },
      { el: $("ob-step-2"), done: s2 },
      { el: $("ob-step-3"), done: s3 }
    ];
    const doneCount = steps.filter((x) => x.done).length;
    if (doneCount === 3) {
      card.classList.add("hidden");
      return;
    }
    card.classList.remove("hidden");
    if ($("ob-progress")) $("ob-progress").textContent = `${doneCount} / 3`;
    let nextAssigned = false;
    steps.forEach((st) => {
      if (!st.el) return;
      st.el.classList.toggle("is-done", st.done);
      const isNext = !st.done && !nextAssigned;
      if (isNext) nextAssigned = true;
      st.el.classList.toggle("is-next", isNext);
    });
  }

  function filteredUnlockedSnapshots() {
    return state.snapshots.filter((s) => !s.locked && (!state.globalBrand || s.brand === state.globalBrand));
  }

  function renderGlobalBrandFilter() {
    const sel = $("global-brand-filter");
    const prev = sel.value;
    const names = [...new Set(state.snapshots.filter((s) => !s.locked).map((s) => s.brand))];
    sel.innerHTML = `<option value="">All brand snapshots</option>` + names.map((n) => `<option value="${BCL.esc(n)}">${BCL.esc(n)}</option>`).join("");
    if (names.includes(prev)) sel.value = prev;
    state.globalBrand = sel.value;
  }

  function renderOverview() {
    const items = filteredUnlockedSnapshots();
    $("ov-count").textContent = String(items.length);
    const metrics = BCLAssessment.metrics(items[0]?.assessment);
    for (const [key, id] of Object.entries({natural:"ov-mention", recommended:"ov-top1", confused:"ov-identity", supported:"ov-evidence"})) {
      $(id).textContent = BCLAssessment.count(metrics[key]);
      $(id + "-note").textContent = metrics[key]?.[2] || "";
    }
    $("ov-sov").textContent = items.length ? items[0].sov + "%" : "—";
    BCL.renderTrendSVG($("ov-trend-svg"), items);
    BCL.renderCompBars($("ov-comp-bars"), items[0] || null);

    const domEl = $("ov-top-domains");
    if (!items.length) {
      domEl.innerHTML = `
        <div class="cx-empty" style="padding:26px 12px;">
          <svg class="cx-ico"><use href="#i-runs"/></svg>
          <strong>No synced evidence yet</strong>
          <span>Sync a run from the extension to see recent answers and their sources.</span>
        </div>`;
      return;
    }
    const latest = items[0];
    domEl.innerHTML = `
      <p class="muted" style="margin:0 0 12px;font-size:13px;">Latest run (<strong style="color:var(--cx-ink);">${BCL.esc(latest.brand)}</strong> · ${BCL.esc(latest.dateLabel)}) collected <strong class="num">${latest.totalRecords}</strong> answers.</p>
      <button class="btn btn-outline btn-sm" id="btn-ov-inspect-latest">View answers and sources</button>
    `;
    $("btn-ov-inspect-latest").onclick = () => {
      switchView("runs");
      openSnapshot(latest.id);
    };
  }

  // --- Brands & Structured Prompt Editor ---
  function stripPromptPrefix(text) {
    return (text || "").replace(/^\s*(?:\d+[\.\)、]|[-*•])\s*/, "").trim();
  }

  function isLongPrompt(text) {
    const s = (text || "").trim();
    const hasCjk = /[\u4e00-\u9fff]/.test(s);
    return hasCjk ? s.length > 45 : s.length > 130;
  }

  function promptLenLabel(text) {
    const s = (text || "").trim();
    const long = isLongPrompt(s);
    const label = `${s.length} characters`;
    return { label: long ? `Long · ${label}` : label, long };
  }

  function getSelectedPlatforms() {
    const box = $("bf-platforms");
    if (!box) return ["doubao", "deepseek", "yuanbao", "kimi", "chatgpt", "perplexity"];
    const vals = [...box.querySelectorAll('input[type="checkbox"]:checked')].map((el) => el.value);
    return vals.length ? vals : ["doubao", "deepseek", "yuanbao"];
  }

  function setSelectedPlatforms(platforms) {
    const box = $("bf-platforms");
    if (!box) return;
    const set = new Set(Array.isArray(platforms) && platforms.length ? platforms : ["doubao", "deepseek", "yuanbao", "kimi", "chatgpt", "perplexity"]);
    box.querySelectorAll('input[type="checkbox"]').forEach((el) => {
      el.checked = set.has(el.value);
    });
  }

  function autoResizeTextarea(ta) {
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.max(24, ta.scrollHeight) + "px";
  }

  function refreshPromptCounts() {
    const list = state.editingPrompts || [];
    if ($("bf-prompt-count")) $("bf-prompt-count").textContent = `${list.length} records`;
    const longCount = list.filter((p) => isLongPrompt(p.text)).length;
    const cleanBtn = $("btn-clean-long-prompts");
    if (cleanBtn) {
      cleanBtn.classList.toggle("hidden", longCount === 0);
      cleanBtn.textContent = `Remove ${longCount} long prompts`;
    }
  }

  function renderPromptEditor() {
    const container = $("bf-prompt-list");
    if (!container) return;
    const list = state.editingPrompts || [];
    refreshPromptCounts();

    if (!list.length) {
      container.innerHTML = `
        <div class="cx-empty" style="padding:28px 14px;border:1px dashed var(--cx-line-2);border-radius:10px;">
          <svg class="cx-ico"><use href="#i-brands"/></svg>
          <strong>No test prompts yet</strong>
          <span>Enter a short question above or generate prompts for the six buying stages.</span>
        </div>`;
      return;
    }

    container.innerHTML = list.map((item, idx) => {
      const len = promptLenLabel(item.text);
      const num = String(idx + 1).padStart(2, "0");
      return `
        <div class="cx-prompt-card ${len.long ? "is-long" : ""}" data-idx="${idx}">
          <div class="cx-prompt-card-top">
            <div class="cx-prompt-meta">
              <span class="cx-prompt-idx">#${num}</span>
              ${item.stage ? `<span class="cx-stage-pill">${BCL.esc(item.stage)}</span>` : ""}
              <span class="cx-len-pill ${len.long ? "is-warn" : ""}">${len.label}</span>
            </div>
            <div class="cx-prompt-acts">
              <button type="button" class="cx-mini-btn btn-p-up" data-idx="${idx}" ${idx === 0 ? "disabled" : ""} title="Move up">↑</button>
              <button type="button" class="cx-mini-btn btn-p-down" data-idx="${idx}" ${idx === list.length - 1 ? "disabled" : ""} title="Move down">↓</button>
              <button type="button" class="cx-mini-btn btn-p-copy" data-idx="${idx}">Copy</button>
              <button type="button" class="cx-mini-btn is-danger btn-p-del" data-idx="${idx}">Delete</button>
            </div>
          </div>
          <textarea class="cx-prompt-edit" rows="1" data-idx="${idx}" placeholder="Enter a buyer question…">${BCL.esc(item.text)}</textarea>
        </div>
      `;
    }).join("");

    container.querySelectorAll(".cx-prompt-edit").forEach((ta) => {
      autoResizeTextarea(ta);
      ta.addEventListener("input", () => {
        const i = Number(ta.dataset.idx);
        state.editingPrompts[i].text = ta.value;
        autoResizeTextarea(ta);
        const card = ta.closest(".cx-prompt-card");
        const len = promptLenLabel(ta.value);
        if (card) {
          card.classList.toggle("is-long", len.long);
          const pill = card.querySelector(".cx-len-pill");
          if (pill) {
            pill.textContent = len.label;
            pill.classList.toggle("is-warn", len.long);
          }
        }
        refreshPromptCounts();
      });
    });

    container.querySelectorAll(".btn-p-up").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.idx);
        if (i <= 0) return;
        const arr = state.editingPrompts;
        [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
        renderPromptEditor();
      };
    });
    container.querySelectorAll(".btn-p-down").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.idx);
        const arr = state.editingPrompts;
        if (i >= arr.length - 1) return;
        [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
        renderPromptEditor();
      };
    });
    container.querySelectorAll(".btn-p-copy").forEach((b) => {
      b.onclick = async () => {
        const txt = state.editingPrompts[Number(b.dataset.idx)]?.text || "";
        await navigator.clipboard.writeText(txt).catch(() => {});
        BCL.toast("Prompt copied");
      };
    });
    container.querySelectorAll(".btn-p-del").forEach((b) => {
      b.onclick = () => {
        const i = Number(b.dataset.idx);
        state.editingPrompts.splice(i, 1);
        renderPromptEditor();
      };
    });
  }

  function addPromptItems(newItems) {
    const existingSet = new Set(state.editingPrompts.map((p) => p.text.trim()).filter(Boolean));
    let added = 0;
    newItems.forEach((item) => {
      const text = stripPromptPrefix(typeof item === "string" ? item : item.text);
      const stage = typeof item === "string" ? "" : (item.stage || "");
      if (!text || existingSet.has(text)) return;
      existingSet.add(text);
      state.editingPrompts.push({ text, stage });
      added++;
    });
    renderPromptEditor();
    return added;
  }

  function fillBrandForm(brand) {
    if (!brand) {
      state.selectedBrandId = null;
      $("brand-form-title").textContent = "New brand profile";
      $("bf-name").value = "";
      $("bf-category").value = "";
      $("bf-audience").value = "";
      $("bf-competitors").value = "";
      state.editingPrompts = [];
      setSelectedPlatforms(["doubao", "deepseek", "yuanbao", "kimi", "chatgpt", "perplexity"]);
      $("btn-delete-brand").classList.add("hidden");
    } else {
      state.selectedBrandId = brand.id;
      $("brand-form-title").textContent = "Edit brand:" + brand.name;
      $("bf-name").value = brand.name || "";
      $("bf-category").value = brand.category || "";
      $("bf-audience").value = brand.audience || "";
      $("bf-competitors").value = (brand.competitors || []).join(", ");
      state.editingPrompts = (brand.prompts || []).map((t) => ({ text: t, stage: "" }));
      setSelectedPlatforms(brand.platforms);
      $("btn-delete-brand").classList.remove("hidden");
    }
    renderPromptEditor();
    renderBrandList();
  }

  function renderBrandList() {
    const el = $("brand-list");
    if (!state.brands.length) {
      el.innerHTML = `
        <div class="cx-empty" style="padding:28px 12px;">
          <svg class="cx-ico"><use href="#i-brands"/></svg>
          <strong>No brand profiles yet</strong>
          <span>Enter a brand and its competitors to create test prompts.</span>
        </div>`;
      return;
    }
    el.innerHTML = state.brands.map((b) => `
      <div class="snap-item ${b.id === state.selectedBrandId ? "active" : ""}" data-id="${b.id}">
        <div style="font-weight:700;">${BCL.esc(b.name)}</div>
        <div class="muted" style="font-size:12px;">${BCL.esc(b.category || "No category")} · ${(b.prompts || []).length} prompts</div>
      </div>
    `).join("");
    el.querySelectorAll(".snap-item").forEach((row) => {
      row.onclick = () => {
        const found = state.brands.find((x) => x.id === Number(row.dataset.id));
        if (found) fillBrandForm(found);
      };
    });
  }

  async function loadBrands() {
    const res = await BCL.api("/api/brands");
    state.brands = res.items || [];
    renderBrandList();
    if (state.brands.length && !state.selectedBrandId) {
      fillBrandForm(state.brands[0]);
    }
    renderOnboarding();
  }

  $("btn-new-brand").onclick = () => fillBrandForm(null);

  $("btn-save-brand").onclick = async () => {
    const prompts = state.editingPrompts.map((p) => p.text.trim()).filter(Boolean);
    const payload = {
      name: $("bf-name").value.trim(),
      category: $("bf-category").value.trim(),
      audience: $("bf-audience").value.trim(),
      competitors: $("bf-competitors").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      prompts,
      platforms: getSelectedPlatforms()
    };
    try {
      let res;
      if (state.selectedBrandId) {
        res = await BCL.api(`/api/brands/${state.selectedBrandId}`, { method: "PUT", body: JSON.stringify(payload) });
      } else {
        res = await BCL.api("/api/brands", { method: "POST", body: JSON.stringify(payload) });
      }
      BCL.toast("Brand saved. You can now load it in the extension.");
      state.selectedBrandId = res.item.id;
      await loadBrands();
      fillBrandForm(res.item);
    } catch (err) {
      BCL.toast(err.message, true);
    }
  };

  $("btn-delete-brand").onclick = async () => {
    if (!state.selectedBrandId) return;
    try {
      await BCL.api(`/api/brands/${state.selectedBrandId}`, { method: "DELETE" });
      BCL.toast("Brand profile deleted");
      state.selectedBrandId = null;
      await loadBrands();
      fillBrandForm(state.brands[0] || null);
    } catch (err) {
      BCL.toast(err.message, true);
    }
  };

  if ($("bf-prompt-new")) {
    $("bf-prompt-new").addEventListener("input", () => {
      const len = promptLenLabel($("bf-prompt-new").value);
      if ($("bf-new-len")) {
        $("bf-new-len").textContent = `${$("bf-prompt-new").value.trim().length} characters`;
        $("bf-new-len").classList.toggle("is-warn", len.long);
      }
    });
    $("bf-prompt-new").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        $("btn-add-prompt")?.click();
      }
    });
  }
  if ($("btn-add-prompt")) {
    $("btn-add-prompt").onclick = () => {
      const val = ($("bf-prompt-new")?.value || "").trim();
      if (!val) return BCL.toast("Enter a question first", true);
      const added = addPromptItems([{ text: val, stage: "Custom" }]);
      $("bf-prompt-new").value = "";
      if ($("bf-new-len")) {
        $("bf-new-len").textContent = "0 characters";
        $("bf-new-len").classList.remove("is-warn");
      }
      BCL.toast(added ? "Prompt added. Save the brand profile to keep your changes." : "This prompt is already in the list.");
    };
  }
  if ($("btn-toggle-bulk")) {
    $("btn-toggle-bulk").onclick = () => $("bf-bulk-drawer")?.classList.toggle("hidden");
  }
  if ($("btn-bulk-cancel")) {
    $("btn-bulk-cancel").onclick = () => $("bf-bulk-drawer")?.classList.add("hidden");
  }
  if ($("btn-bulk-import")) {
    $("btn-bulk-import").onclick = () => {
      const lines = ($("bf-bulk-text")?.value || "").split("\n").map((s) => s.trim()).filter(Boolean);
      if (!lines.length) return BCL.toast("Paste at least one prompt first.", true);
      const added = addPromptItems(lines.map((t) => ({ text: t, stage: "" })));
      $("bf-bulk-text").value = "";
      $("bf-bulk-drawer")?.classList.add("hidden");
      BCL.toast(`Added ${added} prompts`);
    };
  }
  if ($("btn-clean-long-prompts")) {
    $("btn-clean-long-prompts").onclick = () => {
      const before = state.editingPrompts.length;
      state.editingPrompts = state.editingPrompts.filter((p) => !isLongPrompt(p.text));
      const removed = before - state.editingPrompts.length;
      renderPromptEditor();
      BCL.toast(`Removed ${removed} long prompts. Save the brand profile to apply.`);
    };
  }

  // Persist only a digest and an opaque ID. An ambiguous network retry reuses
  // the same request. Explicitly running again after success gets a fresh ID.
  async function analyze(kind, input) {
    const data = new TextEncoder().encode(JSON.stringify([state.me.user.id, kind, input]));
    const digest = await crypto.subtle.digest("SHA-256", data);
    const key = "bcl_analysis:" + Array.from(new Uint8Array(digest)).join(".");
    const requestId = sessionStorage.getItem(key) || crypto.randomUUID();
    sessionStorage.setItem(key, requestId);
    try {
      const result = await BCL.api("/api/analyze/" + kind, {
        method: "POST", body: JSON.stringify({ ...input, requestId })
      });
      sessionStorage.removeItem(key);
      return result;
    } catch (err) {
      if (err.requestId && ["reserved", "unknown"].includes(err.analysisState)) {
        sessionStorage.setItem(key, err.requestId);
      } else if (err.status && err.status !== 504 && err.status !== 500) {
        sessionStorage.removeItem(key);
      }
      throw err;
    }
  }

  $("btn-ai-matrix").onclick = async () => {
    const category = $("bf-category").value.trim();
    if (!category) return BCL.toast("Enter a product or service category first.", true);
    const btn = $("btn-ai-matrix");
    btn.disabled = true;
    $("bf-status").textContent = "Generating prompts for the six buying stages…";
    try {
      const res = await analyze("matrix", {
        category,
        audience: $("bf-audience").value.trim(),
        brand: $("bf-name").value.trim(),
        competitors: $("bf-competitors").value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
        lang: window.bclLang
      });
      const qs = (res.value?.questions || [])
        .map((q) => ({ text: stripPromptPrefix(q.prompt || ""), stage: (q.stage || "").trim() }))
        .filter((q) => q.text);
      const added = addPromptItems(qs);
      $("bf-status").textContent = `Added ${added} prompts (model: ${res.model}). Save to sync.`;
      if (typeof res.remainingCredits === "number" && res.remainingCredits >= 0) {
        updateCreditsBadge(res.remainingCredits);
      }
      BCL.toast(`Generated ${added} prompt cards`);
    } catch (err) {
      $("bf-status").textContent = err.message;
      BCL.toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  };

  // --- Runs & Replays ---
  function renderRunsList() {
    const q = state.searchQuery.toLowerCase();
    const list = state.snapshots.filter((s) => {
      if (state.globalBrand && s.brand !== state.globalBrand) return false;
      if (!q) return true;
      return `${s.brand} ${(s.platforms || []).join(" ")} ${s.dateLabel}`.toLowerCase().includes(q);
    });
    const el = $("runs-list");
    if (!list.length) {
      el.innerHTML = `
        <div class="cx-empty" style="padding:28px 12px;">
          <svg class="cx-ico"><use href="#i-runs"/></svg>
          <strong>No run snapshots yet</strong>
          <span>Complete a run with the Chrome extension to sync it here.</span>
          <button class="btn btn-outline btn-sm" data-goto="settings">Connect extension</button>
        </div>`;
      return;
    }
    el.innerHTML = list.map((s) => `
      <div class="snap-item ${s.locked ? "locked" : ""} ${s.id === state.selectedSnapId ? "active" : ""}" data-id="${BCL.esc(s.id)}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong>${BCL.esc(s.brand)}</strong>
          ${s.locked ? `<span class="tag tag-comp">PRO</span>` : `<span class="tag tag-accent num">${BCLAssessment.names.natural} ${BCLAssessment.count(BCLAssessment.metrics(s.assessment).natural)}</span>`}
        </div>
        <div class="muted" style="font-size:12px;margin-top:3px;">
          ${BCL.esc(s.dateLabel)} · ${BCL.esc((s.platforms || []).join(", "))}
        </div>
      </div>
    `).join("");

    el.querySelectorAll(".snap-item:not(.locked)").forEach((row) => {
      row.onclick = () => openSnapshot(row.dataset.id);
    });
  }

  async function openSnapshot(id) {
    state.selectedSnapId = id;
    renderRunsList();
    try {
      const detail = await BCL.api(`/api/snapshots/${encodeURIComponent(id)}`);
      if (state.selectedSnapId !== id) return;
      state.selectedSnapDetail = detail;
      $("run-detail-title").textContent = `${detail.brand} · ${detail.dateLabel}`;
      $("run-detail-meta").textContent = BCLAssessment.summary(detail.assessment);

      if (detail.unverifiedReviewCount) {
        $("run-detail-meta").textContent += " · Unverified historical reviews are stored separately from current answers.";
      }
      if (detail.shareNeedsReview) {
        $("run-detail-meta").textContent += " · Revoke the unverified link in Shared reports before publishing again.";
      }
      $("btn-share-run").classList.toggle("hidden", Boolean(detail.shareNeedsReview || detail.shareId)
        || state.me.user.plan !== "pro");

      if (detail.shareId) {
        const fullUrl = location.origin + "/r/" + detail.shareId;
        $("run-share-url").innerHTML = `Read-only report:<a href="${BCL.esc(fullUrl)}" target="_blank">${BCL.esc(fullUrl)}</a>`;
        $("run-share-banner").classList.remove("hidden");
      } else {
        $("run-share-banner").classList.add("hidden");
      }

      $("run-replay-container").innerHTML = BCL.renderReplayCards(detail, { allowDiagnose: true });
      $("run-replay-container").querySelectorAll(".assessment-form").forEach(form => {
        form.onsubmit = async event => {
          event.preventDefault();
          const idx = Number(form.dataset.idx);
          const data = Object.fromEntries(new FormData(form));
          const button = form.querySelector("button");
          button.disabled = true;
          try {
            await BCL.api(`/api/snapshots/${encodeURIComponent(id)}/assessments/${idx}`, {
              method:"PUT", body:JSON.stringify({...data, key:detail.recordAssessments[idx].key})
            });
            const res = await BCL.api("/api/snapshots");
            state.snapshots = res.items;
            renderOverview();
            if (state.selectedSnapId === id) await openSnapshot(id);
          } catch (err) { BCL.toast(err.message, true); }
          finally { button.disabled = false; }
        };
      });
      bindDiagnoseButtons();
    } catch (err) {
      BCL.toast(err.message, true);
    }
  }

  function bindDiagnoseButtons() {
    document.querySelectorAll(".btn-ai-diagnose").forEach((btn) => {
      btn.onclick = async () => {
        const idx = Number(btn.dataset.idx);
        const snap = state.selectedSnapDetail;
        if (!snap) return;
        const rec = snap.records[idx];
        const box = $("ai-review-" + idx);
        btn.disabled = true;
        btn.textContent = "Analyzing…";
        try {
          const res = await analyze("review", {
            lang: window.bclLang,
            target: snap.brand,
            competitors: snap.competitors || [],
            question: rec.prompt,
            platform: rec.platform,
            answer: rec.answer,
            citations: rec.citations || [],
            snapshotId: snap.id,
            recordIdx: idx
          });
          box.innerHTML = BCL.renderReviewHTML(res);
          box.classList.remove("hidden");
          btn.textContent = "Analyze again";
          if (typeof res.remainingCredits === "number" && res.remainingCredits >= 0) {
            updateCreditsBadge(res.remainingCredits);
          }
          await loadActions();
          BCL.toast("Analysis saved to the cloud and added to your playbook.");
        } catch (err) {
          BCL.toast(err.message, true);
          btn.textContent = "Analyze with AI";
        } finally {
          btn.disabled = false;
        }
      };
    });
  }

  $("btn-share-run").onclick = async () => {
    if (!state.selectedSnapId) return;
    try {
      const id = state.selectedSnapId;
      const res = await BCL.api(`/api/snapshots/${encodeURIComponent(id)}/share`, { method: "POST" });
      if (state.selectedSnapId !== id) return;
      $("btn-share-run").classList.add("hidden");
      const fullUrl = location.origin + res.shareUrl;
      $("run-share-url").innerHTML = `Read-only report created:<a href="${BCL.esc(fullUrl)}" target="_blank">${BCL.esc(fullUrl)}</a>`;
      $("run-share-banner").classList.remove("hidden");
      BCL.toast("Share link created");
    } catch (err) {
      BCL.toast(err.message, true);
    }
  };

  $("btn-copy-share").onclick = async () => {
    const link = $("run-share-url").querySelector("a")?.href;
    if (!link) return;
    await navigator.clipboard.writeText(link).catch(() => {});
    BCL.toast("Share link copied");
  };

  $("btn-refresh-runs").onclick = () => loadSnapshots();

  // --- Playbook Actions ---
  function renderActions() {
    const el = $("playbook-list");
    const todoCount = state.actions.filter((a) => a.status === "todo").length;
    if ($("nav-todo-badge")) {
      $("nav-todo-badge").textContent = String(todoCount);
      $("nav-todo-badge").classList.toggle("is-hot", todoCount > 0);
    }

    const list = state.actions.filter((a) => {
      if (state.actionFilter !== "all" && a.status !== state.actionFilter) return false;
      const q = state.searchQuery.toLowerCase();
      if (!q) return true;
      return `${a.target} ${a.brand} ${a.change_desc} ${a.retest_prompt}`.toLowerCase().includes(q);
    });
    if (!list.length) {
      el.innerHTML = `
        <div class="cx-empty">
          <svg class="cx-ico"><use href="#i-playbook"/></svg>
          <strong>No actions yet</strong>
          <span>Analyze a conversation in Runs & chat replays to generate actions.</span>
          <button class="btn btn-outline btn-sm" data-goto="runs">Review a run</button>
        </div>`;
      return;
    }
    el.innerHTML = list.map((a) => `
      <div class="action-card ${a.status === "done" ? "is-done" : ""}">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:8px;">
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <span class="tag ${a.status === "done" ? "tag-accent" : "tag-comp"}">${a.status === "done" ? "Done" : "To do"}</span>
            ${a.verifiedEvidence === false ? '<span class="tag tag-muted">Unverified historical evidence</span>' : ""}
            <strong>${BCL.esc(a.target)}</strong>
            ${a.brand ? `<span class="tag tag-muted">${BCL.esc(a.brand)}</span>` : ""}
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-outline btn-sm btn-toggle-act" data-id="${a.id}" data-next="${a.status === "done" ? "todo" : "done"}">
              ${a.status === "done" ? "Mark as to do" : "Mark as done"}
            </button>
            <button class="btn btn-ghost btn-sm btn-del-act" data-id="${a.id}" style="color:var(--danger);">Delete</button>
          </div>
        </div>
        ${a.quote ? `<div class="review-quote">${BCL.esc(a.quote)}</div>` : ""}
        <div style="font-size:13.5px;margin:6px 0;">${BCL.esc(a.change_desc)}</div>
        ${a.retest_prompt ? `<div class="muted" style="font-size:12px;">Retest prompt: ${BCL.esc(a.retest_prompt)}</div>` : ""}
      </div>
    `).join("");

    el.querySelectorAll(".btn-toggle-act").forEach((b) => {
      b.onclick = async () => {
        await BCL.api(`/api/actions/${b.dataset.id}`, { method: "PATCH", body: JSON.stringify({ status: b.dataset.next }) });
        await loadActions();
      };
    });
    el.querySelectorAll(".btn-del-act").forEach((b) => {
      b.onclick = async () => {
        await BCL.api(`/api/actions/${b.dataset.id}`, { method: "DELETE" });
        await loadActions();
      };
    });
  }

  async function loadActions() {
    const res = await BCL.api("/api/actions");
    state.actions = res.items || [];
    renderActions();
  }

  document.querySelectorAll(".act-filter").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll(".act-filter").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.actionFilter = btn.dataset.status;
      renderActions();
    };
  });

  // --- Shared Reports ---
  async function loadShares() {
    const res = await BCL.api("/api/shares");
    state.shares = res.items || [];
    const tbody = $("shares-tbody");
    if (!state.shares.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="muted" style="text-align:center;padding:24px;">No shared reports yet</td></tr>`;
      if ($("shares-total-bar")) $("shares-total-bar").innerHTML = `<span>0 records</span>`;
      return;
    }
    tbody.innerHTML = state.shares.map((s) => {
      const fullUrl = location.origin + s.shareUrl;
      const pct = n => n == null ? "—" : n + "%";
      const link = s.needsReview ? "Public access paused. Revoke this unverified link before sharing again."
        : `<a href="${BCL.esc(fullUrl)}" target="_blank" class="mono tc-link-btn" style="font-size:12px;padding:0;">${BCL.esc(s.shareUrl)}</a>`;
      return `
        <tr>
          <td><strong>${BCL.esc(s.brand)}</strong><div class="muted" style="font-size:12px;">${BCL.esc(s.platforms.join(", "))}</div></td>
          <td>${BCL.esc(s.dateLabel)}</td>
          <td class="num">${pct(s.mentionRate)} / ${pct(s.top1Rate)}</td>
          <td>${link}</td>
          <td>
            <div style="display:flex;gap:8px;">
              ${s.needsReview ? "" : `<button class="tc-link-btn btn-cp-sh" data-url="${BCL.esc(fullUrl)}">Copy</button>`}
              <button class="tc-link-btn is-danger btn-rev-sh" data-id="${BCL.esc(s.snapshotId)}">Revoke</button>
            </div>
          </td>
        </tr>
      `;
    }).join("");
    if ($("shares-total-bar")) $("shares-total-bar").innerHTML = `<span>Total: ${state.shares.length} records</span>`;
    tbody.querySelectorAll(".btn-cp-sh").forEach((b) => {
      b.onclick = async () => {
        await navigator.clipboard.writeText(b.dataset.url).catch(() => {});
        BCL.toast("Report link copied");
      };
    });
    tbody.querySelectorAll(".btn-rev-sh").forEach((b) => {
      b.onclick = async () => {
        await BCL.api(`/api/snapshots/${encodeURIComponent(b.dataset.id)}/share`, { method: "DELETE" });
        BCL.toast("Share link revoked");
        if (state.selectedSnapId === b.dataset.id) await openSnapshot(b.dataset.id);
        loadShares();
      };
    });
  }
  $("btn-refresh-shares").onclick = loadShares;

  // --- Settings & Credit Logs ---
  function applyPlanVisuals(plan) {
    const isPro = plan === "pro";
    if ($("sb-plan")) $("sb-plan").textContent = isPro ? "PRO" : "FREE";
    if ($("tc-plan-pill")) {
      $("tc-plan-pill").textContent = isPro ? "Pro" : "Free";
      $("tc-plan-pill").classList.toggle("cx-chip-primary", isPro);
    }
    if ($("brands-plan-limit")) {
      $("brands-plan-limit").textContent = isPro ? "Pro · Unlimited brands" : "Free · One brand";
      $("brands-plan-limit").classList.toggle("cx-chip-primary", isPro);
    }
    if ($("runs-plan-limit")) {
      $("runs-plan-limit").textContent = isPro ? "Pro · Unlimited history" : "Free · Last 7 days";
    }
    const actions = $("set-plan-actions");
    if (actions && actions.dataset.plan !== plan) {
      actions.dataset.plan = plan;
      actions.open = !isPro;
      actions.classList.remove("hidden");
      $("set-manage-plan").classList.toggle("hidden", !isPro);
      $("set-compare").classList.toggle("hidden", isPro);
      $("set-plan-title").textContent = isPro ? "My Pro benefits" : "Plan & subscription";
    }
    if ($("set-plan-badge")) {
      $("set-plan-badge").textContent = isPro ? "PRO" : "FREE";
      $("set-plan-badge").classList.toggle("cx-chip-primary", true);
    }
    if ($("sb-upgrade-card")) {
      $("sb-upgrade-card").classList.toggle("hidden", isPro);
    }
  }

  function updateCreditsBadge(credits) {
    if (!state.me) return;
    state.me.user.credits = credits;
    const isPro = state.me.user.plan === "pro";
    const cap = isPro ? 200 : 5;
    if ($("topbar-credits")) {
      $("topbar-credits").textContent = credits + " credits";
    }
    if ($("sb-credits-bar")) {
      const pct = Math.min(100, Math.max(0, Math.round((credits / cap) * 100)));
      $("sb-credits-bar").style.width = `${pct}%`;
    }
    if ($("set-credits-text")) {
      $("set-credits-text").textContent = "Account balance " + credits + " credits";
    }
  }

  async function loadBillingStatus() {
    try {
      const [data, catalog] = await Promise.all([
        BCL.api("/api/billing/status"),
        BCL.api("/api/billing/products", {cache:"no-store"}).catch(() => null)
      ]);
      renderBilling(data, catalog);
      if (state.me) {
        state.me.user.plan = data.plan;
        state.me.user.planExpiresAt = data.planExpiresAt;
      }
      applyPlanVisuals(data.plan);
      if ($("set-plan-expire")) {
        $("set-plan-expire").textContent = data.planExpiresAt ? `Expires: ${new Date(data.planExpiresAt * 1000).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}` : "";
      }
      updateCreditsBadge(data.credits);

      const tbody = $("orders-tbody");
      if (tbody) {
        const orders = data.orders || [];
        tbody.innerHTML = orders.length
          ? orders.map((o) => `
            <tr>
              <td class="num muted">${BCL.formatTs(o.created_at)}</td>
              <td class="mono">${BCL.esc(o.provider)}${o.external_order_id ? " · " + BCL.esc(o.external_order_id) : ""}</td>
              <td>${BCL.esc(o.order_type)}</td>
              <td class="num">${o.amount_cents ? (o.amount_cents / 100).toFixed(2) + " " + BCL.esc(o.currency) : o.provider === "admin" ? "Admin grant" : "Redemption code"}</td>
              <td><span class="tag tag-accent">${BCL.esc(o.status)}</span>${o.reversed_cents ? " · " + "Reversed " + (o.reversed_cents / 100).toFixed(2) + " " + BCL.esc(o.currency) : ""}</td>
            </tr>`).join("")
          : `<tr><td colspan="5" class="muted" style="text-align:center;padding:18px;">No orders yet</td></tr>`;
      }
    } catch {
      $("billing-products").textContent = "Billing is unavailable. Try again later.";
    }
  }

  async function loadCreditLogs() {
    const res = await BCL.api("/api/credits/logs");
    const tbody = $("credits-tbody");
    const items = res.items || [];
    if (!items.length) {
      tbody.innerHTML = `<tr><td colspan="3" class="muted" style="text-align:center;padding:20px;">No credit transactions yet</td></tr>`;
      if ($("credits-total-bar")) $("credits-total-bar").innerHTML = `<span>0 records</span>`;
      return;
    }
    tbody.innerHTML = items.map((l) => `
      <tr>
        <td class="num muted">${BCL.formatTs(l.created_at)}</td>
        <td>${BCL.esc(l.reason)}</td>
        <td class="num" style="font-weight:700;color: ${l.delta > 0 ? "var(--tc-green)" : "var(--tc-ink)"};">${l.delta > 0 ? "+" + l.delta : l.delta}</td>
      </tr>
    `).join("");
    if ($("credits-total-bar")) $("credits-total-bar").innerHTML = `<span>Total: ${items.length} records</span>`;
  }

  $("btn-copy-token").onclick = async () => {
    await navigator.clipboard.writeText(BCL.getToken()).catch(() => {});
    localStorage.setItem("bcl_ext_bound", "1");
    renderOnboarding();
    BCL.toast("Extension token copied");
  };

  document.querySelectorAll('a[href="/auth/extension"]').forEach((link) => {
    link.addEventListener("click", () => {
      localStorage.setItem("bcl_ext_bound", "1");
      renderOnboarding();
    });
  });

  $("btn-rotate-token").onclick = async () => {
    try {
      const res = await BCL.api("/api/auth/rotate-token", { method: "POST" });
      BCL.setToken(res.token);
      $("set-token-box").textContent = res.token;
      BCL.toast("Token reset. Reconnect the Chrome extension with the new token.");
    } catch (err) {
      BCL.toast(err.message, true);
    }
  };

  function renderBilling(data, catalog) {
    const container = $("billing-products");
    container.replaceChildren();
    const names = {pro_monthly:"Pro monthly", pro_annual:"Pro annual", pro_pass_30d:"30-day pass",
      pro_pass_90d:"90-day pass", credit_pack_100:"Credit pack"};
    const kinds = {trial:"Trial", legacy:"Legacy", subscription:"Subscription", admin:"Admin grant", redeem:"Redeemed", purchase:"Purchased"};
    const buckets = (data.balance?.buckets || []).map(b => kinds[b.kind] + " " + b.available +
      (b.retained ? " · " + "Paused after expiry" + " " + b.retained : ""));
    $("set-buckets").textContent = [...buckets, "Held " + (data.balance?.reserved || 0)].join(" · ");
    const sub = data.subscription;
    const notes = [];
    if (sub?.status === "canceled") notes.push("Renewal canceled. Access continues through your paid period.");
    if (sub?.status === "expired") notes.push("Plan expired. You can still export local history and revoke reports.");
    if (data.nextGrant) notes.push("Next grant " + data.nextGrant.points + " credits" + " · " + BCL.formatTs(data.nextGrant.grant_at));
    $("set-validity").textContent = notes.join(" ");
    if (!catalog) container.textContent = "Products are unavailable. Try again later.";
    else if (!catalog.items.length) container.textContent = "New purchases are closed. Existing passes and codes remain valid.";
    else if (!data.canPurchase) container.textContent = "Purchases are by invitation only.";
    else for (const p of catalog.items) {
      if (!names[p.planCode]) continue;
      const b = document.createElement("button");
      b.type = "button";
      b.className = p.provider === catalog.preferred ? "btn btn-primary" : "btn btn-outline";
      b.style.cssText = "white-space:normal;height:auto;min-height:38px;padding:9px 14px;text-align:left;width:100%;";
      const credits = p.creditsPerPeriod + " credits";
      const grant = p.periods === 12 ? "Monthly " + credits + " × 12" : p.planCode === "pro_monthly" ? "Monthly " + credits : "One-time grant " + credits;
      b.textContent = [names[p.planCode],p.currency+" "+(p.amountCents/100).toFixed(2),grant,p.provider].join(" · ");
      b.onclick = async () => {
        b.disabled = true;
        try {
          const res = await BCL.api("/api/billing/checkout", {method:"POST", body:JSON.stringify({
            provider:p.provider, planCode:p.planCode, amountCents:p.amountCents, currency:p.currency
          })});
          if (res.checkoutUrl) location.href = res.checkoutUrl;
        } catch (err) {
          BCL.toast(err.message,true);
          await loadBillingStatus();
        } finally { b.disabled = false; }
      };
      container.append(b);
    }
  }

  if ($("btn-redeem-code")) {
    $("btn-redeem-code").onclick = async () => {
      const code = ($("redeem-code-input")?.value || "").trim();
      if (!code) return BCL.toast("Enter a redemption code", true);
      try {
        const res = await BCL.api("/api/billing/redeem", { method: "POST", body: JSON.stringify({ code }) });
        $("redeem-code-input").value = "";
        BCL.toast("Code redeemed. Your benefits and credits have been updated.");
        await Promise.all([loadBillingStatus(), loadCreditLogs(), loadSnapshots()]);
        updateCreditsBadge(res.credits);
      } catch (err) {
        BCL.toast(err.message, true);
      }
    };
  }

  // --- Core Loaders & Event Wiring ---
  async function loadSnapshots() {
    const res = await BCL.api("/api/snapshots");
    state.snapshots = res.items || [];
    renderGlobalBrandFilter();
    renderOverview();
    renderRunsList();
    const unlocked = filteredUnlockedSnapshots();
    if (!state.selectedSnapId && unlocked.length) {
      await openSnapshot(unlocked[0].id);
    }
    renderOnboarding();
  }

  document.querySelectorAll(".nav-item[data-view], .tc-tab[data-view]").forEach((btn) => {
    btn.onclick = () => switchView(btn.dataset.view);
  });
  if ($("tc-notice-bar")) {
    if (localStorage.getItem("bcl_notice_dismissed_v3") === "1") {
      $("tc-notice-bar").classList.add("hidden");
    }
  }
  if ($("tc-notice-close")) {
    $("tc-notice-close").onclick = () => {
      $("tc-notice-bar").classList.add("hidden");
      localStorage.setItem("bcl_notice_dismissed_v3", "1");
    };
  }
  if ($("tc-global-search")) {
    $("tc-global-search").oninput = (e) => {
      state.searchQuery = (e.target.value || "").trim();
      renderRunsList();
      renderActions();
    };
    $("tc-global-search").addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.target.value = "";
        state.searchQuery = "";
        renderRunsList();
        renderActions();
        e.target.blur();
      } else if (e.key === "Enter" && currentView !== "runs" && currentView !== "playbook") {
        switchView("runs");
      }
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && $("tc-global-search")) {
        e.preventDefault();
        $("tc-global-search").focus();
      }
    }
  });
  document.addEventListener("click", (e) => {
    const target = e.target.closest("[data-goto]");
    if (target && target.dataset.goto) {
      switchView(target.dataset.goto);
    }
  });
  $("global-brand-filter").onchange = () => {
    state.globalBrand = $("global-brand-filter").value;
    renderOverview();
    renderRunsList();
  };
  $("btn-logout").onclick = async () => {
    try {
      await BCL.api("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    BCL.setToken("");
    location.href = "/login";
  };
  $("btn-lang").onclick = () => {
    sessionStorage.setItem("bcl_language_view", currentView);
    window.toggleLang();
  };

  async function init() {
    window.applyI18n();
    if (!BCL.getToken()) {
      location.href = "/login";
      return;
    }
    try {
      state.me = await BCL.api("/api/me");
      $("sb-email").textContent = state.me.user.email;
      if ($("sb-avatar-char")) $("sb-avatar-char").textContent = (state.me.user.email[0] || "B").toUpperCase();
      const previousView = sessionStorage.getItem("bcl_language_view");
      sessionStorage.removeItem("bcl_language_view");
      if (previousView) switchView(previousView);
      applyPlanVisuals(state.me.user.plan);
      $("set-token-box").textContent = BCL.getToken();
      if (state.me.user.isAdmin && $("nav-admin-telemetry")) {
        $("nav-admin-telemetry").classList.remove("hidden");
      }
      updateCreditsBadge(state.me.user.credits);
      await Promise.all([loadBrands(), loadSnapshots(), loadActions(), loadShares(), loadCreditLogs(), loadBillingStatus()]);
      renderOnboarding();
    } catch {
      BCL.setToken("");
      location.href = "/login";
    }
  }

  init();
})();
