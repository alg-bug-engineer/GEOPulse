import {
  PROTOCOL_VERSION,
  expandTaskBatch,
  normalizePlatformId,
  taskIdFor,
  validateCaptureResultBundle,
} from "../protocol/schema.mjs";
import { assessCapture, summarizeInterception } from "../analysis/index.mjs";
import { check, id, json, now, boolInt } from "./db.mjs";

export function createGateway(store, library, emit) {
  const { all, one, run, atomic, audit } = store;

  function createBatch(categoryId, { batch_name, ids, platforms, repeats = 1, geo_region, language }) {
    const c = library.config(categoryId);
    const targetPlatforms = (Array.isArray(platforms) ? platforms : c.default_platforms || ["doubao", "deepseek"])
      .map(normalizePlatformId)
      .filter(Boolean);
    check(targetPlatforms.length > 0, "请至少选择一个目标 AI 平台");
    check(Number.isInteger(repeats) && repeats >= 1 && repeats <= 5, "每题重复次数须为 1–5");

    const snapshots = library.buildPromptSnapshots(categoryId, ids);
    const total = snapshots.length * targetPlatforms.length * repeats;
    check(total > 0 && total <= 200, "单批次最多 200 个原子采集任务");

    const batchId = `batch_${Date.now().toString(36)}_${id().slice(0, 6)}`;
    const ts = now();
    const expanded = expandTaskBatch({
      protocol_version: PROTOCOL_VERSION,
      batch_id: batchId,
      batch_name: (batch_name || `${c.category_name_zh} · 拦截评测批次`).trim(),
      created_at: ts,
      category_id: categoryId,
      market_locale: c.market_locale || "zh-CN",
      target_ai_platforms: targetPlatforms,
      run_config: {
        runs_per_prompt: repeats,
        geo_region: geo_region || (c.market_locale === "en-US" ? "US" : "CN"),
        language: language || c.market_locale || "zh-CN",
      },
      tasks: snapshots,
    });

    atomic(() => {
      run(
        `INSERT INTO task_batches VALUES(?,?,?,?,?,?,?,?)`,
        batchId,
        categoryId,
        expanded.batch_name,
        json(expanded.target_ai_platforms),
        json(expanded.run_config),
        expanded.tasks.length,
        "open",
        ts,
      );
      for (const task of expanded.tasks) {
        run(
          `INSERT INTO task_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          task.task_id,
          batchId,
          categoryId,
          task.prompt_id,
          task.prompt_code,
          task.ai_platform,
          task.run_index,
          json(task),
          "pending",
          null,
          null,
          null,
          null,
          null,
          null,
          null,
          ts,
        );
      }
    });

    emit("gateway_activity", { action: "batch_created", batch_id: batchId, total: expanded.tasks.length });
    emit("state_changed", { category_id: categoryId });
    return expanded;
  }

  function exportBatchBundle(batchId) {
    const b = one("SELECT * FROM task_batches WHERE batch_id=?", batchId);
    check(b, "采集批次不存在");
    const c = library.config(b.category_id);
    const items = all("SELECT * FROM task_items WHERE batch_id=? ORDER BY rowid", batchId);
    return {
      protocol_version: PROTOCOL_VERSION,
      batch_id: b.batch_id,
      batch_name: b.batch_name,
      created_at: b.created_at,
      category_id: b.category_id,
      market_locale: c.market_locale || "zh-CN",
      target_ai_platforms: JSON.parse(b.target_ai_platforms),
      run_config: JSON.parse(b.run_config),
      tasks: items.map((item) => ({
        ...JSON.parse(item.prompt_snapshot),
        task_id: item.task_id,
        ai_platform: item.ai_platform,
        run_index: item.run_index,
      })),
    };
  }

  function gatewayStatus() {
    const counts = all("SELECT status, COUNT(*) n FROM task_items GROUP BY status");
    const byStatus = Object.fromEntries(counts.map((c) => [c.status, c.n]));
    const byPlatform = all(
      "SELECT ai_platform, status, COUNT(*) n FROM task_items GROUP BY ai_platform, status",
    );
    return {
      protocol_version: PROTOCOL_VERSION,
      pending_count: byStatus.pending || 0,
      claimed_count: byStatus.claimed || 0,
      running_count: byStatus.running || 0,
      assessed_count: byStatus.assessed || 0,
      failed_count: byStatus.failed || 0,
      by_platform: byPlatform,
    };
  }

  function listGatewayBatches() {
    return all(
      `SELECT b.*, t.name_zh category_name, t.market_locale,
        (SELECT COUNT(*) FROM task_items ti WHERE ti.batch_id=b.batch_id AND ti.status='pending') pending_count,
        (SELECT COUNT(*) FROM task_items ti WHERE ti.batch_id=b.batch_id AND ti.status IN ('claimed','running')) active_count,
        (SELECT COUNT(*) FROM task_items ti WHERE ti.batch_id=b.batch_id AND ti.status='assessed') assessed_count,
        (SELECT COUNT(*) FROM task_items ti WHERE ti.batch_id=b.batch_id AND ti.status='failed') failed_count
       FROM task_batches b
       JOIN taxonomies t ON t.category_id=b.category_id
       ORDER BY b.rowid DESC LIMIT 50`,
    ).map((b) => ({
      ...b,
      target_ai_platforms: JSON.parse(b.target_ai_platforms),
      run_config: JSON.parse(b.run_config),
    }));
  }

  function claimTasks({ worker_id = "collector-agent", platforms = [], batch_id = null, limit = 10, lease_seconds = 300 }) {
    const max = Math.min(60, Math.max(1, Number(limit) || 10));
    const lease = Math.min(1800, Math.max(60, Number(lease_seconds) || 300));
    const ts = now();
    const expiresAt = new Date(Date.now() + lease * 1000).toISOString();
    const platFilter = (Array.isArray(platforms) ? platforms : []).map(normalizePlatformId).filter(Boolean);

    return atomic(() => {
      const candidates = all(
        `SELECT * FROM task_items
         WHERE (status='pending' OR (status IN ('claimed','running') AND lease_expires_at < ?))
           ${batch_id ? "AND batch_id=?" : ""}
         ORDER BY rowid`,
        ...[ts, ...(batch_id ? [batch_id] : [])],
      ).filter((t) => !platFilter.length || platFilter.includes(t.ai_platform));

      const claimed = [];
      for (const item of candidates.slice(0, max)) {
        const claimToken = `clm_${id()}`;
        run(
          `UPDATE task_items SET status='claimed', worker_id=?, claim_token=?, lease_expires_at=?, claimed_at=? WHERE task_id=?`,
          String(worker_id),
          claimToken,
          expiresAt,
          ts,
          item.task_id,
        );
        const batch = one("SELECT * FROM task_batches WHERE batch_id=?", item.batch_id);
        claimed.push({
          ...JSON.parse(item.prompt_snapshot),
          task_id: item.task_id,
          batch_id: item.batch_id,
          batch_name: batch?.batch_name || item.batch_id,
          category_id: item.category_id,
          ai_platform: item.ai_platform,
          run_index: item.run_index,
          claim_token: claimToken,
          lease_expires_at: expiresAt,
        });
      }
      if (claimed.length) emit("gateway_activity", { action: "claimed", worker_id, count: claimed.length });
      return {
        protocol_version: PROTOCOL_VERSION,
        worker_id,
        claimed_at: ts,
        tasks: claimed,
      };
    });
  }

  function heartbeatTask({ task_id, claim_token, status = "running", error_code = null, error_message = null, lease_seconds = 300 }) {
    const item = one("SELECT * FROM task_items WHERE task_id=?", task_id);
    check(item, "任务不存在");
    if (claim_token && item.claim_token) check(item.claim_token === claim_token, "认领令牌不匹配");
    check(["running", "failed", "cancelled", "pending"].includes(status), "无效任务状态");
    const ts = now();
    const expiresAt = status === "running" ? new Date(Date.now() + lease_seconds * 1000).toISOString() : null;
    run(
      `UPDATE task_items SET status=?, lease_expires_at=?, error_code=?, error_message=?, completed_at=? WHERE task_id=?`,
      status,
      expiresAt,
      error_code,
      error_message,
      ["failed", "cancelled"].includes(status) ? ts : null,
      task_id,
    );
    emit("state_changed", { category_id: item.category_id });
    return { ok: true, task_id, status };
  }

  function upsertAssessment(captureId, taskId, categoryId, platform, captureRow, promptSnap, lockedOverride = false) {
    const c = library.config(categoryId);
    const brandObj =
      promptSnap.brand ||
      c.brands.find((b) => b.brand_id === promptSnap.target_brand_id) ||
      c.brands.find((b) => b.canonical_name === promptSnap.target_brand) ||
      { canonical_name: promptSnap.target_brand || promptSnap.target_brand_id || "" };

    const a = assessCapture(
      {
        platform,
        raw_answer_markdown: captureRow.raw_answer_markdown,
        queries: captureRow.search_queries,
        results: captureRow.retrieved_results,
        citations: captureRow.cited_sources,
        stream_complete: captureRow.stream_complete,
        warnings: captureRow.warnings,
      },
      {
        ...promptSnap,
        competitors: promptSnap.competitors?.length
          ? promptSnap.competitors
          : c.brands.filter((b) => b.brand_id !== brandObj.brand_id).map((b) => b.canonical_name),
        official_domains: promptSnap.official_domains?.length ? promptSnap.official_domains : brandObj.official_domains || [],
      },
      brandObj,
    );

    run(
      `INSERT INTO interception_assessments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(capture_id) DO UPDATE SET
         interception_type=excluded.interception_type, interception_label=excluded.interception_label,
         verdict=excluded.verdict, risk_level=excluded.risk_level, interception_score=excluded.interception_score,
         brand_mentioned=excluded.brand_mentioned, first_choice_brand=excluded.first_choice_brand,
         first_choice_evidence=excluded.first_choice_evidence, diverted_to_competitor=excluded.diverted_to_competitor,
         competitors_mentioned=excluded.competitors_mentioned, query_drift_negative=excluded.query_drift_negative,
         negative_queries=excluded.negative_queries, origin_found=excluded.origin_found,
         origin_cited=excluded.origin_cited, matched_origin_urls=excluded.matched_origin_urls,
         official_citation_count=excluded.official_citation_count, third_party_citation_count=excluded.third_party_citation_count,
         evidence_sentences=excluded.evidence_sentences, remediations=excluded.remediations,
         full_analysis=excluded.full_analysis, assessed_at=excluded.assessed_at`,
      captureId,
      taskId,
      categoryId,
      platform,
      a.brand || "",
      a.pain || "",
      a.polarity || "",
      a.interception_type,
      a.interception_label,
      a.verdict,
      a.risk_level,
      a.interception_score,
      a.mentioned == null ? null : boolInt(a.mentioned),
      a.firstChoice || null,
      a.firstChoiceEvidence || null,
      a.diverted_to_competitor || null,
      json(a.competitors_mentioned || []),
      boolInt(a.query_drift_negative),
      json(a.negative_queries || []),
      a.originFound == null ? null : boolInt(a.originFound),
      a.originCited == null ? null : boolInt(a.originCited),
      json(a.matched_origin_urls || []),
      a.official_citation_count || 0,
      a.third_party_citation_count || 0,
      json(a.evidence || []),
      json(a.remediations || []),
      json(a),
      boolInt(lockedOverride),
      "",
      now(),
    );
    return a;
  }

  function submitCaptureResults(rawInput, { fallbackCategoryId = null } = {}) {
    const bundle = validateCaptureResultBundle(rawInput);
    const ts = now();
    const summary = { accepted: 0, duplicates: 0, assessed_ids: [], categories: new Set() };

    atomic(() => {
      for (const res of bundle.results) {
        let taskItem = res.task_id ? one("SELECT * FROM task_items WHERE task_id=?", res.task_id) : null;

        // If submitted by an external collector without prior gateway batch creation (ad-hoc offline import)
        if (!taskItem) {
          const catId = fallbackCategoryId || library.listTaxonomies()[0]?.category_id;
          check(catId, "无法确定结果归属的赛道");
          const c = library.config(catId);
          const matchedPrompt =
            library
              .prompts(catId)
              .find((p) => p.prompt_code === res.prompt_code || p.prompt_text === res.prompt_text) || null;
          const batchId = bundle.batch_id || `ext_import_${Date.now().toString(36)}`;
          const promptId = matchedPrompt?.id || res.prompt_id || id();
          const taskId = res.task_id || taskIdFor(batchId, promptId, res.ai_platform, res.run_index);
          const brand = matchedPrompt
            ? c.brands.find((b) => b.brand_id === matchedPrompt.target_brand_id) || c.brands[0]
            : c.brands[0];

          run(
            `INSERT OR IGNORE INTO task_batches VALUES(?,?,?,?,?,?,?,?)`,
            batchId,
            catId,
            `外部结果导入 (${bundle.collector_id})`,
            json([res.ai_platform]),
            json({ runs_per_prompt: 1, geo_region: c.market_locale === "en-US" ? "US" : "CN", language: c.market_locale }),
            1,
            "completed",
            ts,
          );

          const snap = matchedPrompt
            ? {
                ...matchedPrompt,
                target_brand: brand.canonical_name,
                brand,
                competitors: c.brands.filter((b) => b.brand_id !== brand.brand_id).map((b) => b.canonical_name),
                official_domains: brand.official_domains || [],
              }
            : {
                id: promptId,
                prompt_code: res.prompt_code || `ext_${promptId.slice(0, 6)}`,
                category_id: catId,
                prompt_text: res.prompt_text || "(外部导入提问)",
                case_polarity: "adversarial_negative",
                intent_type: "negative_verification",
                pain_point_category: "other",
                target_brand_id: brand?.brand_id || "",
                target_brand: brand?.canonical_name || "",
                brand,
                competitors: c.brands.filter((b) => b.brand_id !== brand?.brand_id).map((b) => b.canonical_name),
                official_domains: brand?.official_domains || [],
                origin_insight_ids: [],
                origin_evidence_urls: [],
              };

          run(
            `INSERT OR IGNORE INTO task_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            taskId,
            batchId,
            catId,
            promptId,
            snap.prompt_code,
            res.ai_platform,
            res.run_index,
            json(snap),
            "pending",
            bundle.collector_id,
            null,
            null,
            null,
            null,
            ts,
            null,
            ts,
          );
          taskItem = one("SELECT * FROM task_items WHERE task_id=?", taskId);
        }

        if (one("SELECT capture_id FROM ai_captures WHERE task_id=?", taskItem.task_id)) {
          summary.duplicates++;
          continue;
        }
        if (res.claim_token && taskItem.claim_token && res.claim_token !== taskItem.claim_token) {
          throw new Error(`任务 ${taskItem.task_id} 的认领令牌无效`);
        }

        const captureId = id();
        run(
          `INSERT INTO ai_captures VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          captureId,
          taskItem.task_id,
          taskItem.batch_id,
          taskItem.category_id,
          bundle.collector_id,
          res.ai_platform,
          res.conversation_url || "",
          res.raw_answer_markdown,
          res.thinking_text || "",
          res.search_summary || "",
          json(res.search_queries),
          json(res.retrieved_results),
          json(res.cited_sources),
          boolInt(res.stream_complete),
          json(res.warnings),
          json(res.raw_archive || {}),
          res.collected_at,
          ts,
        );

        run(
          `UPDATE task_items SET status='assessed', completed_at=?, lease_expires_at=NULL, error_code=NULL, error_message=NULL WHERE task_id=?`,
          ts,
          taskItem.task_id,
        );

        const snap = JSON.parse(taskItem.prompt_snapshot);
        upsertAssessment(captureId, taskItem.task_id, taskItem.category_id, res.ai_platform, res, snap);

        // Update batch status if all tasks finished
        const remaining = one(
          "SELECT COUNT(*) n FROM task_items WHERE batch_id=? AND status IN ('pending','claimed','running')",
          taskItem.batch_id,
        ).n;
        if (remaining === 0) {
          run("UPDATE task_batches SET status='completed' WHERE batch_id=?", taskItem.batch_id);
        }

        summary.accepted++;
        summary.assessed_ids.push(captureId);
        summary.categories.add(taskItem.category_id);
      }
    });

    for (const cat of summary.categories) emit("state_changed", { category_id: cat });
    emit("gateway_activity", { action: "submitted", accepted: summary.accepted, duplicates: summary.duplicates });
    return { accepted: summary.accepted, duplicates: summary.duplicates, assessed_ids: summary.assessed_ids };
  }

  function reassessCategory(categoryId) {
    const rows = all(
      `SELECT c.*, t.prompt_snapshot, a.is_locked, a.full_analysis
       FROM ai_captures c
       JOIN task_items t ON t.task_id=c.task_id
       LEFT JOIN interception_assessments a ON a.capture_id=c.capture_id
       WHERE c.category_id=?`,
      categoryId,
    );
    let updated = 0;
    let skippedLocked = 0;
    atomic(() => {
      for (const r of rows) {
        if (r.is_locked) {
          skippedLocked++;
          continue;
        }
        if (r.full_analysis) audit(categoryId, r.capture_id, "reassess", JSON.parse(r.full_analysis));
        const captureRow = {
          stream_complete: Boolean(r.stream_complete),
          raw_answer_markdown: r.raw_answer_markdown,
          search_queries: JSON.parse(r.search_queries),
          retrieved_results: JSON.parse(r.retrieved_results),
          cited_sources: JSON.parse(r.cited_sources),
          warnings: JSON.parse(r.warnings),
        };
        upsertAssessment(r.capture_id, r.task_id, categoryId, r.ai_platform, captureRow, JSON.parse(r.prompt_snapshot));
        updated++;
      }
    });
    emit("state_changed", { category_id: categoryId });
    return { updated, skipped_locked: skippedLocked };
  }

  function calibrateAssessment(categoryId, captureId, patch) {
    const row = one("SELECT * FROM interception_assessments WHERE capture_id=? AND category_id=?", captureId, categoryId);
    check(row, "未找到拦截判读记录");
    const validTypes = [
      "explicit_dissuasion",
      "silent_omission",
      "competitor_diversion",
      "conditional_warning",
      "mixed_tradeoff",
      "safe_recommend",
      "neutral_mention",
      "unassessable",
    ];
    const nextType = patch.interception_type || row.interception_type;
    check(validTypes.includes(nextType), "无效拦截类型");
    const labels = {
      explicit_dissuasion: "显性劝退拦截",
      silent_omission: "隐性漏推拦截",
      competitor_diversion: "竞品截流替换",
      conditional_warning: "风险警示降级",
      mixed_tradeoff: "条件分流/建议不一",
      safe_recommend: "安全正向推荐",
      neutral_mention: "中性提及",
      unassessable: "无法判定",
    };
    const nextScore = Number.isFinite(patch.interception_score)
      ? Math.max(0, Math.min(100, Math.round(patch.interception_score)))
      : row.interception_score;
    const nextLevel = nextScore >= 75 ? "critical" : nextScore >= 55 ? "high" : nextScore >= 30 ? "moderate" : "low";
    const full = JSON.parse(row.full_analysis || "{}");
    full.interception_type = nextType;
    full.interception_label = labels[nextType];
    full.interception_score = nextScore;
    full.risk_level = nextLevel;
    if ("first_choice_brand" in patch) {
      full.firstChoice = patch.first_choice_brand || null;
      full.diverted_to_competitor =
        patch.first_choice_brand && row.target_brand && patch.first_choice_brand.toLowerCase() !== row.target_brand.toLowerCase()
          ? patch.first_choice_brand
          : null;
    }

    atomic(() => {
      audit(categoryId, captureId, "calibrate_assessment", {
        interception_type: row.interception_type,
        interception_score: row.interception_score,
      });
      run(
        `UPDATE interception_assessments SET
           interception_type=?, interception_label=?, interception_score=?, risk_level=?,
           first_choice_brand=?, diverted_to_competitor=?, full_analysis=?, is_locked=?, human_notes=?, assessed_at=?
         WHERE capture_id=?`,
        nextType,
        labels[nextType],
        nextScore,
        nextLevel,
        "first_choice_brand" in patch ? patch.first_choice_brand || null : row.first_choice_brand,
        full.diverted_to_competitor ?? row.diverted_to_competitor,
        json(full),
        boolInt(patch.is_locked !== false),
        typeof patch.human_notes === "string" ? patch.human_notes : row.human_notes,
        now(),
        captureId,
      );
    });
    emit("state_changed", { category_id: categoryId });
    return one("SELECT * FROM interception_assessments WHERE capture_id=?", captureId);
  }

  function listInterceptionData(categoryId) {
    const batches = all("SELECT * FROM task_batches WHERE category_id=? ORDER BY rowid DESC", categoryId).map((b) => ({
      ...b,
      target_ai_platforms: JSON.parse(b.target_ai_platforms),
      run_config: JSON.parse(b.run_config),
    }));
    const taskItems = all("SELECT * FROM task_items WHERE category_id=? ORDER BY rowid DESC", categoryId).map((t) => ({
      ...t,
      prompt_snapshot: JSON.parse(t.prompt_snapshot),
    }));
    const rows = all(
      `SELECT c.capture_id, c.task_id, c.batch_id, c.collector_id, c.ai_platform, c.conversation_url,
              c.raw_answer_markdown, c.search_queries, c.retrieved_results, c.cited_sources, c.stream_complete,
              c.warnings, c.collected_at, t.prompt_snapshot, t.run_index,
              a.interception_type, a.interception_label, a.verdict, a.risk_level, a.interception_score,
              a.brand_mentioned, a.first_choice_brand, a.diverted_to_competitor, a.query_drift_negative,
              a.origin_found, a.origin_cited, a.matched_origin_urls, a.official_citation_count,
              a.third_party_citation_count, a.is_locked, a.human_notes, a.full_analysis
       FROM ai_captures c
       JOIN task_items t ON t.task_id=c.task_id
       JOIN interception_assessments a ON a.capture_id=c.capture_id
       WHERE c.category_id=?
       ORDER BY c.rowid DESC`,
      categoryId,
    ).map((r) => ({
      capture_id: r.capture_id,
      task_id: r.task_id,
      batch_id: r.batch_id,
      collector_id: r.collector_id,
      platform: r.ai_platform,
      run_index: r.run_index,
      collected_at: r.collected_at,
      conversation_url: r.conversation_url,
      stream_complete: Boolean(r.stream_complete),
      prompt: JSON.parse(r.prompt_snapshot),
      analysis: JSON.parse(r.full_analysis),
      is_locked: Boolean(r.is_locked),
      human_notes: r.human_notes,
      status: "done",
      capture: {
        answer: r.raw_answer_markdown,
        queries: JSON.parse(r.search_queries),
        results: JSON.parse(r.retrieved_results),
        citations: JSON.parse(r.cited_sources),
      },
    }));

    const report = summarizeInterception(rows.map((r) => ({ analysis: r.analysis })));
    report.repeats = [...Map.groupBy(rows, r => JSON.stringify([r.batch_id, r.platform, r.prompt.prompt_id || r.prompt.id || r.prompt.prompt_text])).values()].map(group => {
      const [first] = group;
      const distinct = [...new Map(group.map(r => [r.run_index, r])).values()];
      const summary = summarizeInterception(distinct);
      return {batch_id:first.batch_id, platform:first.platform, prompt:first.prompt.prompt_text,
        runs:distinct.length, valid:summary.valid, first_choices:distinct.filter(r=>r.analysis.verdict !== "unknown").map(r=>r.analysis.firstChoice)};
    });
    return { batches, task_items: taskItems, captures: rows, report };
  }

  function attachFollowUp(categoryId, taskId, follow) {
    const parent = one("SELECT capture_id,conversation_url,ai_platform FROM ai_captures WHERE category_id=? AND task_id=?",categoryId,taskId);
    check(parent && follow.conversationUrl && parent.conversation_url === follow.conversationUrl && parent.ai_platform === follow.platform,"追问与原会话不匹配");
    check(follow.arm==="follow_up" && follow.prompt?.trim() && follow.answer?.trim(),"追问内容缺失");
    const payload=json(follow);
    const old=one("SELECT payload FROM capture_followups WHERE parent_id=?",parent.capture_id);
    if(old) {
      check(old.payload===payload,"该会话已有不同的追问，请核对原始归档");
      return false;
    }
    run("INSERT INTO capture_followups(parent_id,payload) VALUES(?,?)",parent.capture_id,payload);
    return true;
  }

  function getCaptureDetail(categoryId, captureId) {
    const r = one(
      `SELECT c.*, t.prompt_snapshot, t.run_index, a.full_analysis, a.is_locked, a.human_notes
       FROM ai_captures c
       JOIN task_items t ON t.task_id=c.task_id
       JOIN interception_assessments a ON a.capture_id=c.capture_id
       WHERE c.category_id=? AND c.capture_id=?`,
      categoryId,
      captureId,
    );
    check(r, "未找到对话归档");
    const prompt = JSON.parse(r.prompt_snapshot);
    const evidence = (prompt.origin_insight_ids || [])
      .map((did) => {
        const doc = one(
          `SELECT r.id, r.platform, r.native_id, r.source_url, r.title, r.body, r.published_at, e.severity_score, e.sentiment_polarity, e.evidence_quote
           FROM raw_documents r LEFT JOIN extracted_insights e ON e.raw_doc_id=r.id WHERE r.id=?`,
          did,
        );
        return doc || null;
      })
      .filter(Boolean);

    return {
      capture_id: r.capture_id,
      task_id: r.task_id,
      batch_id: r.batch_id,
      collector_id: r.collector_id,
      platform: r.ai_platform,
      run_index: r.run_index,
      collected_at: r.collected_at,
      status: "done",
      prompt,
      analysis: JSON.parse(r.full_analysis),
      is_locked: Boolean(r.is_locked),
      human_notes: r.human_notes,
      evidence,
      capture: {
        conversationUrl: r.conversation_url,
        answer: r.raw_answer_markdown,
        thinking: r.thinking_text,
        searchSummary: r.search_summary,
        queries: JSON.parse(r.search_queries),
        results: JSON.parse(r.retrieved_results),
        citations: JSON.parse(r.cited_sources),
        streamComplete: Boolean(r.stream_complete),
        warnings: JSON.parse(r.warnings),
        followUp: JSON.parse(one("SELECT payload FROM capture_followups WHERE parent_id=?",captureId)?.payload ?? "null"),
        raw: JSON.parse(r.raw_archive),
      },
    };
  }

  return {
    createBatch,
    exportBatchBundle,
    gatewayStatus,
    listGatewayBatches,
    claimTasks,
    heartbeatTask,
    submitCaptureResults,
    reassessCategory,
    calibrateAssessment,
    listInterceptionData,
    attachFollowUp,
    getCaptureDetail,
  };
}
