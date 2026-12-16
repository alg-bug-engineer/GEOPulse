import { parse, stringify } from "yaml";
import { createHash } from "node:crypto";
import { analyze, clusters, generatePrompts, riskWeight, DEFAULT_CONFIG, extractMinedQueries } from "../mining/index.mjs";
import { buildDemoSeed } from "../mining/demo-seed.mjs";
import { assessCapture } from "../analysis/index.mjs";
import { taskIdFor, expandTaskBatch, PROTOCOL_VERSION } from "../protocol/schema.mjs";
import { check, json, now, id, boolInt } from "./db.mjs";

export const polarities = ["adversarial_negative", "neutral_selection", "positive_baseline"];
export const sentiments = ["negative", "mixed", "neutral", "positive"];
const validKey = (s) => typeof s === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(s);
const nonempty = (s) => typeof s === "string" && s.trim().length > 0;
const strings = (a) => Array.isArray(a) && a.every(nonempty);
const hash = (value) => createHash("sha256").update(json(value)).digest("hex");

export function validateConfig(input) {
  check(input?.category_id && input.category_name_zh && input.brands, "请提供品类 ID、名称及品牌");
  const c = {
    ...DEFAULT_CONFIG,
    sector: input.sector || "自定义行业",
    category_name_en: input.category_name_en || input.category_name_zh,
    market_locale: input.market_locale === "en-US" ? "en-US" : "zh-CN",
    default_platforms: Array.isArray(input.default_platforms) && input.default_platforms.length ? input.default_platforms : ["doubao", "deepseek"],
    user_scenarios: Array.isArray(input.user_scenarios) ? input.user_scenarios : [],
    scenario: input.scenario || input.category_name_zh,
    ...input,
  };
  check(typeof c.scenario === "string", "场景必须是文本");
  check(validKey(c.category_id) && nonempty(c.category_name_zh), "分类需英文 ID 和名称");
  check(Number.isInteger(c.min_length) && c.min_length >= 1 && c.min_length <= 1000, "最短长度需为 1–1000");
  check(
    typeof c.inherit_parent === "boolean" && strings(c.blacklist) && strings(c.seed_pain_keywords),
    "请检查继承设置及黑名单、种子词",
  );
  check(
    Array.isArray(c.pains) &&
      c.pains.length &&
      c.pains.every((p) => validKey(p.key) && nonempty(p.label) && strings(p.keywords)),
    "请检查痛点 ID、名称与关键词",
  );
  check(Array.isArray(c.brands) && c.brands.length, "请至少添加一个品牌");
  c.brands = c.brands.map((b) => {
    check(validKey(b.brand_id) && nonempty(b.canonical_name), "请检查品牌 ID 和品牌名");
    check(b.description === undefined || typeof b.description === "string", "简介应为文本");
    const v = {
      description: "",
      aliases: [],
      product_lines: [],
      official_domains: [],
      competitor_ids: [],
      app_ids: [],
      ...b,
    };
    for (const f of ["aliases", "product_lines", "official_domains", "competitor_ids", "app_ids"]) {
      check(Array.isArray(v[f]), f + " 需要数组");
      if (f === "app_ids") v[f] = v[f].map(String);
      v[f] = v[f].map((x) => (typeof x === "string" ? x.trim() : x)).filter((x) => x !== "");
      check(strings(v[f]), f + " 需要字符串列表");
    }
    return v;
  });
  check(
    new Set(c.brands.map((b) => b.brand_id)).size === c.brands.length &&
      new Set(c.pains.map((p) => p.key)).size === c.pains.length,
    "品牌或痛点 ID 重复",
  );
  check(
    new Set(c.brands.map((b) => b.canonical_name.trim().toLowerCase())).size === c.brands.length,
    "品牌名称重复",
  );
  return c;
}

export function corpus(store) {
  const { one, all, run, audit, atomic } = store;

  function listTaxonomies() {
    return all("SELECT * FROM taxonomies ORDER BY rowid").map((t) => ({
      category_id: t.category_id,
      sector: t.sector,
      name_zh: t.name_zh,
      name_en: t.name_en,
      market_locale: t.market_locale,
      default_platforms: JSON.parse(t.default_platforms),
      scenario: t.scenario,
      config_version: t.config_version,
    }));
  }

  function getConfig(categoryId) {
    const t = one("SELECT * FROM taxonomies WHERE category_id=?", categoryId);
    check(t, "找不到赛道/品类: " + categoryId);
    const brands = all("SELECT * FROM brand_registry WHERE category_id=? ORDER BY rowid", categoryId).map((b) => ({
      brand_id: b.brand_id,
      canonical_name: b.canonical_name,
      description: b.description || "",
      aliases: JSON.parse(b.aliases),
      product_lines: JSON.parse(b.product_lines),
      official_domains: JSON.parse(b.official_domains),
      competitor_ids: JSON.parse(b.competitor_ids),
      app_ids: JSON.parse(b.app_ids),
    }));
    const ruleSet = one(
      "SELECT * FROM cleaning_rule_sets WHERE category_id=? AND is_active=1 ORDER BY rowid DESC LIMIT 1",
      categoryId,
    );
    return {
      category_id: t.category_id,
      sector: t.sector,
      category_name_zh: t.name_zh,
      category_name_en: t.name_en,
      market_locale: t.market_locale,
      default_platforms: JSON.parse(t.default_platforms),
      scenario: t.scenario,
      user_scenarios: JSON.parse(t.user_scenarios),
      pains: JSON.parse(t.pain_taxonomy),
      seed_pain_keywords: JSON.parse(t.seed_pain_keywords),
      config_version: t.config_version,
      rule_version: ruleSet?.version_tag || "v1.0",
      min_length: ruleSet?.min_length ?? 12,
      inherit_parent: ruleSet ? Boolean(ruleSet.inherit_parent) : true,
      blacklist: ruleSet ? JSON.parse(ruleSet.blacklist) : [],
      regex_drops: ruleSet ? JSON.parse(ruleSet.regex_drops) : [],
      brands,
    };
  }

  function saveConfig(input, create = false) {
    const c = validateConfig(typeof input === "string" ? parse(input, { maxAliasCount: 0 }) : input);
    const k = c.category_id;
    const ts = now();
    return atomic(() => {
      const existing = one("SELECT category_id FROM taxonomies WHERE category_id=?", k);
      if (create) check(!existing, "该赛道 ID 已存在");
      run(
        `INSERT INTO taxonomies VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(category_id) DO UPDATE SET
           sector=excluded.sector, name_zh=excluded.name_zh, name_en=excluded.name_en,
           market_locale=excluded.market_locale, default_platforms=excluded.default_platforms,
           scenario=excluded.scenario, user_scenarios=excluded.user_scenarios,
           pain_taxonomy=excluded.pain_taxonomy, seed_pain_keywords=excluded.seed_pain_keywords,
           config_version=excluded.config_version, updated_at=excluded.updated_at`,
        k,
        c.sector || "自定义行业",
        c.category_name_zh,
        c.category_name_en || c.category_name_zh,
        c.market_locale || "zh-CN",
        json(c.default_platforms || ["doubao", "deepseek"]),
        c.scenario || c.category_name_zh,
        json(c.user_scenarios || []),
        json(c.pains),
        json(c.seed_pain_keywords),
        c.config_version || "2026.12",
        ts,
      );

      const keepIds = new Set(c.brands.map((b) => b.brand_id));
      for (const old of all("SELECT brand_id FROM brand_registry WHERE category_id=?", k)) {
        if (!keepIds.has(old.brand_id)) run("DELETE FROM brand_registry WHERE category_id=? AND brand_id=?", k, old.brand_id);
      }
      for (const b of c.brands) {
        run(
          `INSERT INTO brand_registry VALUES(?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(category_id, brand_id) DO UPDATE SET
             canonical_name=excluded.canonical_name, description=excluded.description,
             aliases=excluded.aliases, product_lines=excluded.product_lines,
             official_domains=excluded.official_domains, competitor_ids=excluded.competitor_ids,
             app_ids=excluded.app_ids, updated_at=excluded.updated_at`,
          k,
          b.brand_id,
          b.canonical_name,
          b.description || "",
          json(b.aliases || []),
          json(b.product_lines || []),
          json(b.official_domains || []),
          json(b.competitor_ids || []),
          json(b.app_ids || []),
          ts,
        );
      }

      run("UPDATE cleaning_rule_sets SET is_active=0 WHERE category_id=?", k);
      const verCount = one("SELECT COUNT(*) n FROM cleaning_rule_sets WHERE category_id=?", k).n;
      run(
        `INSERT INTO cleaning_rule_sets VALUES(?,?,?,?,?,?,?,1,?)`,
        id(),
        k,
        `v1.${verCount}`,
        c.min_length,
        boolInt(c.inherit_parent),
        json(c.blacklist),
        json(c.regex_drops || []),
        ts,
      );

      audit(k, k, "config", c);
      return k;
    });
  }

  function brandHistory(categoryId, brandId) {
    const versions = [];
    for (const row of all(
      "SELECT created_at, payload FROM audit_history WHERE category_id=? AND action='config' ORDER BY id",
      categoryId,
    )) {
      const brand = JSON.parse(row.payload).brands?.find((v) => v.brand_id === brandId);
      if (brand && json(versions.at(-1)?.brand) !== json(brand)) {
        versions.push({ created: row.created_at, brand });
      }
    }
    return versions.reverse();
  }

  function docs(categoryId) {
    return all(
      `SELECT r.id, r.category_id, r.platform, r.doc_type, r.native_id, r.parent_native_id, r.thread_root_id,
              r.source_url, r.source_scope, r.app_id, r.title, r.body, r.author, r.language, r.published_at,
              r.metrics, r.search_query_context, r.content_hash, r.rule_matched_brands, r.brand_origin,
              r.inherited_from_parent, r.parent_context, r.extracted_urls, r.process_status, r.filter_reason,
              r.first_fetched_at, r.last_fetched_at,
              e.target_brands, e.compared_brands, e.mentioned_models, e.is_actionable, e.sentiment_polarity,
              e.is_sarcasm, e.pain_point_category, e.matched_keywords, e.specific_issue, e.specific_issue_zh,
              e.user_scenario, e.severity_score, e.evidence_quote, e.referenced_urls, e.pipeline_version,
              e.model_used, e.review_status, e.is_locked, e.human_notes, e.reviewed_at
       FROM raw_documents r
       JOIN extracted_insights e ON e.raw_doc_id = r.id
       WHERE r.category_id=?
       ORDER BY r.rowid DESC`,
      categoryId,
    ).map((r) => ({
      ...r,
      metrics: JSON.parse(r.metrics),
      rule_matched_brands: JSON.parse(r.rule_matched_brands),
      inherited_from_parent: Boolean(r.inherited_from_parent),
      parent_context: r.parent_context ? JSON.parse(r.parent_context) : null,
      extracted_urls: JSON.parse(r.extracted_urls),
      target_brands: JSON.parse(r.target_brands),
      compared_brands: JSON.parse(r.compared_brands),
      mentioned_models: JSON.parse(r.mentioned_models),
      is_actionable: Boolean(r.is_actionable),
      is_sarcasm: Boolean(r.is_sarcasm),
      matched_keywords: JSON.parse(r.matched_keywords),
      referenced_urls: JSON.parse(r.referenced_urls),
      is_locked: Boolean(r.is_locked),
      note: r.human_notes || "",
    }));
  }

  function rawPayload(categoryId, docId) {
    const row = one("SELECT raw_payload FROM raw_documents WHERE category_id=? AND id=?", categoryId, docId);
    return row ? JSON.parse(row.raw_payload) : null;
  }

  function ingest(categoryId, rows) {
    check(Array.isArray(rows) && rows.length > 0 && rows.length <= 2500, "每次导入 1–2500 条语料");
    const c = getConfig(categoryId);
    const parents = docs(categoryId);
    const inputs = rows.map((row) => {
      if (typeof row === "string") row = { body: row };
      check(nonempty(row?.body) || nonempty(row?.title), "每条语料需要正文或标题");
      check(!row.source_url || /^https?:\/\//i.test(row.source_url), "来源仅支持 HTTP(S) 链接");
      for (const field of ["body", "title", "source_url", "published_at", "doc_type"]) {
        check(row[field] == null || typeof row[field] === "string", field + " 应为文本");
      }
      check(row.metrics?.rating == null || Number.isFinite(row.metrics.rating), "星级必须为数字");
      const d = { platform: "manual", doc_type: "comment", ...row };
      delete d.is_locked;
      delete d.target_brands;
      delete d.note;
      d.native_id = String(d.native_id || hash([d.source_url, d.title, d.body]));
      check(nonempty(d.platform), "来源平台缺失");
      return d;
    });

    const counters = { added: 0, duplicates: 0, filtered: 0, updated: 0, mined: 0 };
    const context = [...inputs, ...parents];
    const ts = now();
    const survivedForMining = [];

    return atomic(() => {
      for (const [idx, d] of inputs.entries()) {
        const lbl = analyze(d, c, context);
        const existingByIdentity = one(
          "SELECT id, content_hash, raw_payload FROM raw_documents WHERE category_id=? AND platform=? AND native_id=?",
          categoryId,
          d.platform,
          d.native_id,
        );
        const existingByContent = !existingByIdentity
          ? one(
              `SELECT r.id, r.raw_payload FROM raw_documents r
               JOIN extracted_insights e ON e.raw_doc_id = r.id
               WHERE r.category_id=? AND r.content_hash=? AND e.target_brands=?`,
              categoryId,
              lbl.hash,
              json(lbl.target_brands),
            )
          : null;

        if (existingByIdentity) {
          if (existingByIdentity.content_hash === lbl.hash) {
            // Unchanged content: update engagement metrics & last_fetched_at only
            run(
              "UPDATE raw_documents SET metrics=?, last_fetched_at=? WHERE id=?",
              json(lbl.metrics || {}),
              ts,
              existingByIdentity.id,
            );
            counters.duplicates++;
          } else {
            // Author edited original post: archive old snapshot & update raw_payload
            run(
              "INSERT OR IGNORE INTO duplicate_snapshots VALUES(?,?,?,?,?)",
              categoryId,
              hash([existingByIdentity.id, existingByIdentity.content_hash]),
              existingByIdentity.id,
              existingByIdentity.raw_payload,
              ts,
            );
            run(
              "UPDATE raw_documents SET content_hash=?, raw_payload=?, title=?, body=?, metrics=?, needs_reprocess=1, last_fetched_at=? WHERE id=?",
              lbl.hash,
              json(rows[idx]),
              lbl.title,
              lbl.body,
              json(lbl.metrics || {}),
              ts,
              existingByIdentity.id,
            );
            counters.updated++;
          }
          continue;
        }

        if (existingByContent) {
          if (existingByContent.raw_payload !== json(rows[idx])) {
            run(
              "INSERT OR IGNORE INTO duplicate_snapshots VALUES(?,?,?,?,?)",
              categoryId,
              hash(rows[idx]),
              existingByContent.id,
              json(rows[idx]),
              ts,
            );
          }
          counters.duplicates++;
          continue;
        }

        run(
          `INSERT INTO raw_documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          lbl.id,
          categoryId,
          lbl.platform,
          lbl.doc_type || "comment",
          lbl.native_id,
          lbl.parent_native_id || null,
          lbl.thread_root_id || null,
          lbl.source_url || "",
          lbl.source_scope || "",
          lbl.app_id || null,
          lbl.title || "",
          lbl.body || "",
          lbl.author || null,
          lbl.language || "zh",
          lbl.published_at || null,
          json(lbl.metrics || {}),
          lbl.search_query_context || null,
          lbl.hash,
          json(rows[idx]),
          json(lbl.rule_matched_brands || []),
          lbl.brand_origin || "none",
          boolInt(lbl.inherited_from_parent),
          lbl.parent_context ? json(lbl.parent_context) : null,
          json(lbl.extracted_urls || []),
          lbl.filter_reason ? "filtered_out" : "rule_survived",
          lbl.filter_reason || null,
          0,
          ts,
          ts,
        );

        run(
          `INSERT INTO extracted_insights VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          lbl.id,
          lbl.id,
          categoryId,
          json(lbl.target_brands || []),
          json(lbl.compared_brands || []),
          json(lbl.mentioned_models || []),
          boolInt(!lbl.filter_reason),
          lbl.sentiment_polarity || "neutral",
          boolInt(lbl.is_sarcasm),
          lbl.pain_point_category || "other",
          json(lbl.matched_keywords || []),
          lbl.specific_issue || "",
          lbl.specific_issue_zh || "",
          lbl.user_scenario || "",
          Number(lbl.severity_score) || 1,
          lbl.evidence_quote || "",
          json(lbl.referenced_urls || []),
          lbl.pipeline_version || "rules_v2",
          null,
          "auto_pending",
          0,
          "",
          null,
          ts,
          ts,
        );

        counters.added++;
        if (lbl.filter_reason) counters.filtered++;
        else survivedForMining.push(lbl);
      }

      if (survivedForMining.length) {
        const mined = extractMinedQueries(survivedForMining, c);
        for (const mq of mined) {
          const res = run(
            `INSERT OR IGNORE INTO mined_queries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            id(),
            categoryId,
            mq.raw_doc_id,
            mq.platform,
            mq.source_url,
            mq.raw_question,
            mq.question_zh,
            mq.target_brand_id,
            json(mq.compared_brand_ids),
            mq.pain_point_category,
            mq.intent_type,
            mq.suggested_polarity,
            mq.heat_score,
            null,
            "pending",
            ts,
          );
          if (res.changes > 0) counters.mined++;
        }
      }
      return counters;
    });
  }

  function relabel(categoryId, ids, action, patch = {}, preview = false, overrideConfig = null) {
    const c = overrideConfig ? { ...getConfig(categoryId), ...overrideConfig } : getConfig(categoryId);
    const context = docs(categoryId);
    const targets = context.filter((d) => ids.includes(d.id));
    check(targets.length && new Set(ids).size === targets.length, "找不到指定语料");
    const results = { changed: 0, locked: 0, filtered: 0, restored: 0, samples: [] };
    const ts = now();

    return atomic(() => {
      for (const old of targets) {
        let nextReason = old.filter_reason;
        let nextStatus = old.review_status;
        let nextLocked = old.is_locked;
        let nextActionable = old.is_actionable;
        let item = { ...old };

        if (action === "replay" || action === "replay_rules" || action === "model") {
          if (old.is_locked) {
            results.locked++;
            continue;
          }
          if (action === "replay" || action === "replay_rules") {
            const raw = rawPayload(categoryId, old.id);
            const analyzed = analyze(
              {
                ...(typeof raw === "object" && raw ? raw : { body: old.body }),
                native_id: old.native_id,
                platform: old.platform,
                doc_type: old.doc_type,
                app_id: old.app_id,
                parent_native_id: old.parent_native_id,
                thread_root_id: old.thread_root_id,
                published_at: old.published_at,
                source_url: old.source_url,
                metrics: old.metrics,
              },
              c,
              context,
            );
            item = { ...old, ...analyzed };
            nextReason = analyzed.filter_reason;
            nextActionable = !analyzed.filter_reason;
            nextStatus = "auto_pending";
            nextLocked = false;
          } else {
            item = { ...old, ...patch };
            nextStatus = "auto_pending";
            nextReason = null;
            nextActionable = true;
          }
        } else if (action === "discard") {
          nextActionable = false;
          nextReason = "human_discarded";
          nextStatus = "rejected";
          nextLocked = true;
        } else if (action === "restore") {
          nextActionable = true;
          nextReason = null;
          nextStatus = "auto_pending";
          nextLocked = false;
        } else if (action === "unlock") {
          nextLocked = false;
        } else if (action === "verify" || action === "edit") {
          for (const f of [
            "target_brands",
            "compared_brands",
            "mentioned_models",
            "pain_point_category",
            "sentiment_polarity",
            "severity_score",
            "specific_issue",
            "specific_issue_zh",
            "user_scenario",
            "is_sarcasm",
            "note",
          ]) {
            if (f in patch) item[f] = patch[f];
          }
          check(
            strings(item.target_brands) &&
              item.target_brands.length &&
              item.target_brands.every((v) => c.brands.some((b) => b.brand_id === v)),
            "请指定有效品牌",
          );
          check(
            (item.pain_point_category === "other" || c.pains.some((p) => p.key === item.pain_point_category)) &&
              sentiments.includes(item.sentiment_polarity),
            "请指定痛点与极性",
          );
          check(Number.isInteger(item.severity_score) && item.severity_score >= 1 && item.severity_score <= 5, "严重度需 1–5");
          nextReason = null;
          nextActionable = true;
          nextLocked = true;
          nextStatus = action === "edit" ? "human_edited" : "human_verified";
        } else {
          throw new Error("未知复核操作: " + action);
        }

        results.changed++;
        if (nextReason) results.filtered++;
        if (old.filter_reason && !nextReason) results.restored++;
        if (preview && results.samples.length < 15 && Boolean(old.filter_reason) !== Boolean(nextReason)) {
          results.samples.push({
            id: old.id,
            body: old.body.slice(0, 100),
            before_reason: old.filter_reason,
            after_reason: nextReason,
          });
        }

        if (!preview) {
          audit(categoryId, old.id, action, { review_status: old.review_status, filter_reason: old.filter_reason });
          run(
            `UPDATE raw_documents SET rule_matched_brands=?, brand_origin=?, inherited_from_parent=?, parent_context=?, process_status=?, filter_reason=?, needs_reprocess=0 WHERE id=?`,
            json(item.rule_matched_brands || item.target_brands || []),
            item.brand_origin || "explicit",
            boolInt(item.inherited_from_parent),
            item.parent_context ? json(item.parent_context) : null,
            nextReason ? "filtered_out" : action === "model" ? "extracted" : "rule_survived",
            nextReason || null,
            old.id,
          );
          run(
            `UPDATE extracted_insights SET
               target_brands=?, compared_brands=?, mentioned_models=?, is_actionable=?,
               sentiment_polarity=?, is_sarcasm=?, pain_point_category=?, matched_keywords=?,
               specific_issue=?, specific_issue_zh=?, user_scenario=?, severity_score=?,
               evidence_quote=?, pipeline_version=?, model_used=?, review_status=?,
               is_locked=?, human_notes=?, reviewed_at=?, updated_at=?
             WHERE raw_doc_id=?`,
            json(item.target_brands || []),
            json(item.compared_brands || []),
            json(item.mentioned_models || []),
            boolInt(nextActionable),
            item.sentiment_polarity || "neutral",
            boolInt(item.is_sarcasm),
            item.pain_point_category || "other",
            json(item.matched_keywords || []),
            item.specific_issue || "",
            item.specific_issue_zh || "",
            item.user_scenario || "",
            Number(item.severity_score) || 1,
            item.evidence_quote || "",
            item.pipeline_version || "rules_v2",
            item.model_used || null,
            nextStatus,
            boolInt(nextLocked),
            item.note || "",
            nextLocked ? ts : null,
            ts,
            old.id,
          );
        }
      }
      return results;
    });
  }

  function listMinedQueries(categoryId) {
    return all("SELECT * FROM mined_queries WHERE category_id=? ORDER BY heat_score DESC, rowid DESC", categoryId).map((m) => ({
      ...m,
      compared_brand_ids: JSON.parse(m.compared_brand_ids),
    }));
  }

  function promoteMinedQuery(categoryId, mqId, customText) {
    const mq = one("SELECT * FROM mined_queries WHERE category_id=? AND id=?", categoryId, mqId);
    check(mq, "未找到挖掘提问");
    const c = getConfig(categoryId);
    const ts = now();
    const text = (customText || mq.raw_question).trim();
    const docRow = mq.raw_doc_id ? one("SELECT source_url FROM raw_documents WHERE id=?", mq.raw_doc_id) : null;
    const urls = [mq.source_url, docRow?.source_url].filter(Boolean);
    const signature = hash([categoryId, mq.suggested_polarity, text, mq.raw_doc_id ? [mq.raw_doc_id] : []]);
    const existing = one("SELECT id, payload FROM prompt_pool WHERE category_id=? AND signature=?", categoryId, signature);
    if (existing) {
      run("UPDATE mined_queries SET status='promoted', promoted_prompt_id=? WHERE id=?", existing.id, mqId);
      return existing.id;
    }
    const pk = id();
    const brandId = mq.target_brand_id || c.brands[0]?.brand_id || "";
    const clusterKey = brandId ? `${categoryId}:${brandId}:${mq.pain_point_category}` : "";
    run(
      `INSERT INTO prompt_pool VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      pk,
      `pmt_${pk.slice(0, 8)}`,
      categoryId,
      clusterKey,
      brandId,
      json(c.brands.filter((b) => b.brand_id !== brandId).map((b) => b.brand_id)),
      text,
      mq.question_zh || text,
      c.market_locale || "zh-CN",
      mq.intent_type || "user_question",
      mq.suggested_polarity || "adversarial_negative",
      "constrained_buyer",
      mq.pain_point_category || "other",
      c.scenario || "",
      Number((mq.heat_score / 10).toFixed(2)),
      json(mq.raw_doc_id ? [mq.raw_doc_id] : []),
      json([...new Set(urls)]),
      mq.platform === "google_paa" ? "paa_direct" : "community_mined",
      1,
      0,
      "",
      signature,
      ts,
      ts,
    );
    run("UPDATE mined_queries SET status='promoted', promoted_prompt_id=? WHERE id=?", pk, mqId);
    return pk;
  }

  function dismissMinedQuery(categoryId, mqId) {
    run("UPDATE mined_queries SET status='dismissed' WHERE category_id=? AND id=?", categoryId, mqId);
  }

  function groups(categoryId, decay = true, items = docs(categoryId)) {
    return clusters(
      items.filter((x) => !x.filter_reason && x.is_actionable !== false && !["discarded", "rejected"].includes(x.review_status)),
      { decay },
    );
  }

  function prompts(categoryId) {
    return all("SELECT * FROM prompt_pool WHERE category_id=? ORDER BY rowid DESC", categoryId).map((p) => ({
      ...p,
      competitor_ids: JSON.parse(p.competitor_ids),
      origin_insight_ids: JSON.parse(p.origin_insight_ids),
      origin_evidence_urls: JSON.parse(p.origin_evidence_urls),
      is_active: Boolean(p.is_active),
      is_locked: Boolean(p.is_locked),
    }));
  }

  function drafts(categoryId, key, ids) {
    const c = getConfig(categoryId);
    const group = groups(categoryId).find((g) => g.key === key);
    check(group, "痛点聚类不存在，请刷新");
    check(Array.isArray(ids) && ids.length > 0 && ids.length <= 5, "请选择 1 至 5 条证据语料");
    group.items = group.items.filter((d) => ids.includes(d.id));
    check(group.items.length === ids.length, "部分证据已不在此聚类，请重新选择");
    return generatePrompts(group, c, { extras: true }).map((p) => ({
      ...p,
      risk_weight: Number(
        group.items
          .filter((i) => p.origin_insight_ids.includes(i.id) && ["negative", "mixed"].includes(i.sentiment_polarity))
          .reduce((n, i) => n + riskWeight(i), 0)
          .toFixed(2),
      ),
    }));
  }

  function publish(categoryId, key, ids, edits) {
    const originals = drafts(categoryId, key, ids);
    check(Array.isArray(edits) && edits.length > 0, "请至少勾选一条评测问题");
    const ts = now();
    return atomic(() => {
      const saved = [];
      for (const edit of edits) {
        const base = originals.find((o) => o.id === edit.id);
        check(base && nonempty(edit.prompt_text) && edit.prompt_text.length <= 3000, "请检查提示词及证据");
        const text = edit.prompt_text.trim();
        const textZh = nonempty(edit.prompt_text_zh) ? edit.prompt_text_zh.trim() : base.prompt_text_zh || text;
        const signature = hash([key, base.case_polarity, text, [...base.origin_insight_ids].sort()]);
        if (one("SELECT id FROM prompt_pool WHERE category_id=? AND signature=?", categoryId, signature)) continue;
        const pk = id();
        const method = text === base.prompt_text ? base.generation_method : edit.generation_method || "human_edited";
        run(
          `INSERT INTO prompt_pool VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          pk,
          `pmt_${pk.slice(0, 8)}`,
          categoryId,
          base.cluster_key,
          base.target_brand_id,
          json(base.competitor_ids || []),
          text,
          textZh,
          base.language || "zh-CN",
          base.intent_type,
          base.case_polarity,
          base.persona_level,
          base.pain_point_category,
          base.user_scenario || "",
          Number(base.risk_weight) || 0,
          json(base.origin_insight_ids),
          json(base.origin_evidence_urls),
          method,
          1,
          0,
          "",
          signature,
          ts,
          ts,
        );
        saved.push(one("SELECT * FROM prompt_pool WHERE id=?", pk));
      }
      return saved.map((p) => ({
        ...p,
        competitor_ids: JSON.parse(p.competitor_ids),
        origin_insight_ids: JSON.parse(p.origin_insight_ids),
        origin_evidence_urls: JSON.parse(p.origin_evidence_urls),
        is_active: Boolean(p.is_active),
        is_locked: Boolean(p.is_locked),
      }));
    });
  }

  function editPrompt(categoryId, pk, patch) {
    const old = prompts(categoryId).find((p) => p.id === pk);
    check(old, "未找到问题");
    const item = { ...old };
    if ("prompt_text" in patch) {
      check(!old.is_locked && nonempty(patch.prompt_text) && patch.prompt_text.length <= 3000, "问题已锁定或文本无效");
      item.prompt_text = patch.prompt_text.trim();
      item.prompt_text_zh = nonempty(patch.prompt_text_zh) ? patch.prompt_text_zh.trim() : item.prompt_text;
      item.generation_method = "human_edited";
    }
    if (typeof patch.human_notes === "string") item.human_notes = patch.human_notes;
    if (typeof patch.is_locked === "boolean") item.is_locked = patch.is_locked;
    if (typeof patch.is_active === "boolean") item.is_active = patch.is_active;
    const signature = hash([item.cluster_key, item.case_polarity, item.prompt_text, [...item.origin_insight_ids].sort()]);
    atomic(() => {
      run(
        `UPDATE prompt_pool SET prompt_text=?, prompt_text_zh=?, generation_method=?, is_locked=?, is_active=?, human_notes=?, signature=?, updated_at=? WHERE id=?`,
        item.prompt_text,
        item.prompt_text_zh,
        item.generation_method,
        boolInt(item.is_locked),
        boolInt(item.is_active),
        item.human_notes || "",
        signature,
        now(),
        pk,
      );
      audit(categoryId, pk, "edit_prompt", { prompt_text: old.prompt_text, is_locked: old.is_locked });
    });
  }

  function buildPromptSnapshots(categoryId, promptIds) {
    const c = getConfig(categoryId);
    const docMap = new Map(docs(categoryId).map((d) => [d.id, d]));
    const selected = prompts(categoryId).filter((p) => p.is_active && promptIds.includes(p.id));
    check(selected.length > 0 && selected.length === new Set(promptIds).size, "请选择已启用的评测问题");
    return selected.map((p) => {
      const b = c.brands.find((x) => x.brand_id === p.target_brand_id);
      check(b, "目标品牌已移除，请核对词库");
      return {
        ...p,
        target_brand: b.canonical_name,
        brand: b,
        brand_aliases: b.aliases || [],
        product_lines: b.product_lines || [],
        competitors: c.brands.filter((x) => x.brand_id !== b.brand_id).map((x) => x.canonical_name),
        official_domains: b.official_domains || [],
        origin_evidence_urls: p.origin_evidence_urls.length
          ? p.origin_evidence_urls
          : p.origin_insight_ids.map((did) => docMap.get(did)?.source_url).filter(Boolean),
      };
    });
  }

  function seedDemoData() {
    const k = "portable_power_station";
    const c = getConfig(k);
    const { docs: demoDocs, demoCaptures } = buildDemoSeed();
    const ingestRes = ingest(k, demoDocs);
    const ecoGroup = groups(k).find((g) => g.brand === "ecoflow" && g.pain === "warranty") || groups(k)[0];
    const ts = now();

    let createdPrompts = [];
    if (ecoGroup) {
      const docIds = ecoGroup.items.slice(0, 3).map((d) => d.id);
      const gen = drafts(k, ecoGroup.key, docIds).slice(0, 3);
      try {
        createdPrompts = publish(k, ecoGroup.key, docIds, gen);
      } catch {
        createdPrompts = [];
      }
    }

    const pool = prompts(k);
    const byPolarity = (pol) => pool.find((p) => p.case_polarity === pol) || pool[0];
    const batchId = "batch_demo_ecoflow_v1";

    if (!one("SELECT batch_id FROM task_batches WHERE batch_id=?", batchId) && pool.length) {
      const snaps = buildPromptSnapshots(
        k,
        [...new Set(demoCaptures.map((d) => byPolarity(d.polarity)?.id).filter(Boolean))],
      );
      const batchBundle = expandTaskBatch({
        protocol_version: PROTOCOL_VERSION,
        batch_id: batchId,
        batch_name: "EcoFlow 出海决策拦截演示批次 (P0 自发污染闭环)",
        category_id: k,
        market_locale: "en-US",
        target_ai_platforms: ["perplexity", "chatgpt"],
        run_config: { runs_per_prompt: 1, geo_region: "US", language: "en-US" },
        tasks: snaps,
      });

      atomic(() => {
        run(
          "INSERT OR IGNORE INTO task_batches VALUES(?,?,?,?,?,?,?,?)",
          batchId,
          k,
          batchBundle.batch_name,
          json(batchBundle.target_ai_platforms),
          json(batchBundle.run_config),
          demoCaptures.length,
          "completed",
          ts,
        );
        for (const dc of demoCaptures) {
          const p = byPolarity(dc.polarity);
          const snap = snaps.find((s) => s.id === p.id) || snaps[0];
          const taskId = taskIdFor(batchId, snap.id, dc.platform, 1);
          run(
            "INSERT OR IGNORE INTO task_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            taskId,
            batchId,
            k,
            snap.id,
            snap.prompt_code,
            dc.platform,
            1,
            json(snap),
            "assessed",
            "demo-seed",
            null,
            null,
            null,
            null,
            ts,
            ts,
            ts,
          );
          const capId = id();
          run(
            "INSERT OR IGNORE INTO ai_captures VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            capId,
            taskId,
            batchId,
            k,
            "demo-seed",
            dc.platform,
            `https://demo.brandcitelab.local/${dc.platform}/${capId.slice(0, 8)}`,
            dc.answer,
            "",
            "",
            json(dc.queries),
            json(dc.results),
            json(dc.citations),
            1,
            "[]",
            "{}",
            ts,
            ts,
          );
          const a = assessCapture(
            {
              ai_platform: dc.platform,
              raw_answer_markdown: dc.answer,
              queries: dc.queries,
              results: dc.results,
              citations: dc.citations,
            },
            snap,
            snap.brand,
          );
          run(
            "INSERT OR IGNORE INTO interception_assessments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            capId,
            taskId,
            k,
            dc.platform,
            a.brand,
            a.pain,
            a.polarity,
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
            0,
            "",
            ts,
          );
        }
      });
    }
    return { category_id: k, ingest: ingestRes, prompts_created: createdPrompts.length, batch_id: batchId };
  }

  return {
    listTaxonomies,
    config: getConfig,
    save: saveConfig,
    brandHistory,
    docs,
    raw: rawPayload,
    ingest,
    relabel,
    minedQueries: listMinedQueries,
    promoteMinedQuery,
    dismissMinedQuery,
    prompts,
    groups,
    drafts,
    publish,
    editPrompt,
    buildPromptSnapshots,
    seedDemoData,
    yaml: (k) => stringify(getConfig(k)),
  };
}
