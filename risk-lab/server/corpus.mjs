import { parse, stringify } from "yaml";
import { createHash } from "node:crypto";
import { analyze, clusters, generatePrompts, riskWeight, DEFAULT_CONFIG } from "../mining/index.mjs";
import { check, json, now, id } from "./db.mjs";
export const polarities = ["adversarial_negative", "neutral_selection", "positive_baseline"];
export const sentiments = ["negative", "mixed", "neutral", "positive"];
const validKey = (s) => typeof s === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(s);
const nonempty = (s) => typeof s === "string" && s.trim().length > 0;
const strings = (a) => Array.isArray(a) && a.every(nonempty);
const hash = (value) => createHash("sha256").update(json(value)).digest("hex");
export function validateConfig(input) {
  check(input?.category_id && input.category_name_zh && input.brands, "请提供品类 ID、名称及品牌");
  const c = { ...DEFAULT_CONFIG, scenario: input.category_name_zh, ...input };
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
  check(Array.isArray(c.brands) && c.brands.length, "请添加品牌");
  c.brands = c.brands.map((b) => {
    check(validKey(b.brand_id) && nonempty(b.canonical_name), "请检查品牌 ID 和品牌名");
    const v = { aliases: [], product_lines: [], official_domains: [], app_ids: [], ...b };
    for (const f of ["aliases", "product_lines", "official_domains", "app_ids"]) {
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
  return c;
}
function compact(item) {
  const { raw_payload, rawPayload, raw, author, ...fields } = item;
  return fields;
}
export function corpus(store) {
  const { one, all, run, audit, atomic } = store;
  function config(key) {
    const row = one("SELECT config FROM categories WHERE key=?", key);
    check(row, "找不到品类");
    return JSON.parse(row.config);
  }
  function save(input, create = false) {
    const c = validateConfig(typeof input === "string" ? parse(input, { maxAliasCount: 0 }) : input);
    const k = c.category_id;
    return atomic(() => {
      const prev = one("SELECT config FROM categories WHERE key=?", k);
      if (create) check(!prev, "该分类 ID 已存在");
      run(
        "INSERT INTO categories VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET config=excluded.config, updated=excluded.updated",
        k,
        json(c),
        now(),
      );
      audit(k, k, "config", c);
      return k;
    });
  }
  if (!one("SELECT key FROM categories LIMIT 1")) save(DEFAULT_CONFIG);
  const categories = () =>
    all("SELECT key,json_extract(config,'$.category_name_zh') name FROM categories ORDER BY rowid");
  const docs = (k) =>
    all("SELECT labels,created FROM documents WHERE category=? ORDER BY rowid DESC", k).map((d) => ({
      ...JSON.parse(d.labels),
      created: d.created,
    }));
  const raw = (k, key) =>
    JSON.parse(one("SELECT raw FROM documents WHERE category=? AND id=?", k, key)?.raw || "null");
  const prompts = (k) =>
    all("SELECT payload FROM prompts WHERE category=? ORDER BY rowid DESC", k).map((p) =>
      JSON.parse(p.payload),
    );
  function ingest(k, rows) {
    check(Array.isArray(rows) && rows.length > 0 && rows.length <= 2500, "每次导入 1–2500 条语料");
    const c = config(k),
      parents = docs(k);
    const inputs = rows.map((row) => {
      if (typeof row === "string") row = { body: row };
      check(nonempty(row?.body) || nonempty(row?.title), "每条语料需要正文或标题");
      check(!row.source_url || /^https?:\/\//i.test(row.source_url), "来源仅支持 HTTP(S) 链接");
      for (const field of ["body", "title", "source_url", "published_at", "doc_type"])
        check(row[field] == null || typeof row[field] === "string", field + " 应为文本");
      check(row.metrics?.rating == null || Number.isFinite(row.metrics.rating), "星级必须为数字");
      const d = { platform: "manual", doc_type: "comment", ...row };
      delete d.is_locked;
      delete d.target_brands;
      delete d.note;
      d.native_id = String(d.native_id || hash([d.source_url, d.title, d.body]));
      check(nonempty(d.platform), "来源平台缺失");
      return d;
    });
    const counters = { added: 0, duplicates: 0, filtered: 0 };
    const context = [...inputs, ...parents];
    return atomic(() => {
      for (const [idx, d] of inputs.entries()) {
        const label = compact(analyze(d, c, context));
        const location = json([d.platform, d.native_id]);
        const duplicate = one(
          "SELECT id,raw FROM documents WHERE category=? AND (location=? OR (digest=? AND json_extract(labels,'$.target_brands')=?))",
          k,
          location,
          label.hash,
          json(label.target_brands),
        );
        if (duplicate) {
          if (duplicate.raw !== json(rows[idx]))
            run(
              "INSERT OR IGNORE INTO duplicate_snapshots VALUES(?,?,?,?,?)",
              k,
              duplicate.id,
              hash(rows[idx]),
              json(rows[idx]),
              now(),
            );
          counters.duplicates++;
          continue;
        }
        label.review_status = "auto_pending";
        label.is_locked = false;
        run(
          "INSERT INTO documents VALUES(?,?,?,?,?,?,?)",
          label.id,
          k,
          location,
          label.hash,
          json(rows[idx]),
          json(label),
          now(),
        );
        counters.added++;
        if (label.filter_reason) counters.filtered++;
      }
      return counters;
    });
  }
  function relabel(k, ids, action, patch = {}, preview = false) {
    const c = config(k),
      context = docs(k);
    const targets = context.filter((d) => ids.includes(d.id));
    check(targets.length && new Set(ids).size === targets.length, "找不到语料");
    const results = { changed: 0, locked: 0, filtered: 0 };
    return atomic(() => {
      for (const old of targets) {
        let item = { ...old };
        if (action === "replay" || action === "model") {
          if (old.is_locked) {
            results.locked++;
            continue;
          }
          if (action === "replay") {
            const d = raw(k, old.id);
            item = {
              ...compact(
                analyze(
                  {
                    ...(typeof d === "object" ? d : { body: d }),
                    native_id: old.native_id,
                    platform: old.platform,
                    doc_type: old.doc_type,
                  },
                  c,
                  context,
                ),
              ),
              review_status: "auto_pending",
              is_locked: false,
            };
          } else item = { ...item, ...patch, review_status: "auto_pending" };
        } else if (action === "discard") {
          Object.assign(item, {
            is_actionable: false,
            filter_reason: "human_discarded",
            process_status: "filtered_out",
            review_status: "discarded",
            is_locked: true,
          });
        } else if (action === "restore") {
          Object.assign(item, {
            filter_reason: null,
            process_status: "actionable",
            review_status: "auto_pending",
            is_locked: false,
            is_actionable: true,
          });
        } else if (action === "verify") {
          for (const f of [
            "target_brands",
            "pain_point_category",
            "sentiment_polarity",
            "severity_score",
            "specific_issue_zh",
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
            typeof item.specific_issue_zh === "string" &&
              typeof item.is_sarcasm === "boolean" &&
              (item.note == null || typeof item.note === "string"),
            "请检查复核字段",
          );
          check(
            (item.pain_point_category === "other" ||
              c.pains.some((p) => p.key === item.pain_point_category)) &&
              sentiments.includes(item.sentiment_polarity),
            "请指定痛点与极性",
          );
          check(
            Number.isInteger(item.severity_score) && item.severity_score >= 1 && item.severity_score <= 5,
            "严重度需 1–5",
          );
          Object.assign(item, {
            filter_reason: null,
            process_status: "actionable",
            is_actionable: true,
            is_locked: true,
            review_status: "human_verified",
          });
        } else throw new Error("未知复核操作");
        results.changed++;
        if (item.filter_reason) results.filtered++;
        if (!preview) {
          audit(k, old.id, action, old);
          run("UPDATE documents SET labels=? WHERE id=?", json({ ...item, id: old.id }), old.id);
        }
      }
      return results;
    });
  }
  function groups(k, decay = true, items = docs(k)) {
    return clusters(
      items.filter((x) => !x.filter_reason),
      { decay },
    );
  }
  function drafts(k, key, ids) {
    const c = config(k);
    const group = groups(k).find((g) => g.key === key);
    check(group, "痛点组不存在，请刷新");
    check(Array.isArray(ids) && ids.length > 0 && ids.length <= 5, "请选择 1 至 5 条语料");
    group.items = group.items.filter((d) => ids.includes(d.id));
    check(group.items.length === ids.length, "部分证据已不在此组，请重新选择");
    check(group.items.length, "没有可用的证据");
    return generatePrompts(group, c, { extras: true }).map((p) => ({
      ...p,
      risk_weight: Number(
        group.items
          .filter(
            (i) =>
              p.origin_insight_ids.includes(i.id) && ["negative", "mixed"].includes(i.sentiment_polarity),
          )
          .reduce((n, i) => n + riskWeight(i), 0)
          .toFixed(2),
      ),
    }));
  }
  function publish(k, key, ids, edits) {
    const originals = drafts(k, key, ids);
    check(Array.isArray(edits) && edits.length > 0, "请至少选择一个问题");
    return atomic(() => {
      const saved = [];
      for (const edit of edits) {
        const base = originals.find((o) => o.id === edit.id);
        check(base && nonempty(edit.prompt_text) && edit.prompt_text.length <= 3000, "请检查提示词及证据");
        const text = edit.prompt_text.trim();
        const signature = hash([key, base.case_polarity, text, [...base.origin_insight_ids].sort()]);
        if (one("SELECT id FROM prompts WHERE category=? AND signature=?", k, signature)) continue;
        const pk = id();
        const payload = {
          ...base,
          id: pk,
          prompt_id: pk,
          prompt_code: "pmt_" + pk.slice(0, 8),
          prompt_text: text,
          prompt_text_zh: text,
          is_active: true,
          is_locked: false,
          created: now(),
          generation_method: text === base.prompt_text ? base.generation_method : "human_edited",
        };
        run("INSERT INTO prompts VALUES(?,?,?,?,?)", pk, k, signature, json(payload), now());
        saved.push(payload);
      }
      return saved;
    });
  }
  function editPrompt(k, pk, patch) {
    const old = prompts(k).find((p) => p.id === pk);
    check(old, "未找到问题");
    const item = { ...old };
    if ("prompt_text" in patch) {
      check(
        !old.is_locked && nonempty(patch.prompt_text) && patch.prompt_text.length <= 3000,
        "问题已锁定或文本无效",
      );
      item.prompt_text = item.prompt_text_zh = patch.prompt_text.trim();
      item.generation_method = "human_edited";
    }
    for (const f of ["is_locked", "is_active"]) if (typeof patch[f] === "boolean") item[f] = patch[f];
    const signature = hash([
      item.cluster_key,
      item.case_polarity,
      item.prompt_text,
      [...item.origin_insight_ids].sort(),
    ]);
    atomic(() => {
      run(
        "UPDATE prompts SET payload=?, signature=?, updated=? WHERE id=?",
        json(item),
        signature,
        now(),
        pk,
      );
      audit(k, pk, "edit", old);
    });
  }
  function batch(k, { ids, platforms, repeats }) {
    check(
      Array.isArray(platforms) &&
        platforms.length &&
        platforms.every((x) => ["deepseek", "doubao"].includes(x)) &&
        new Set(platforms).size === platforms.length,
      "请选择目标平台",
    );
    check(Number.isInteger(repeats) && repeats >= 1 && repeats <= 5, "每个问题可运行 1–5 次");
    const c = config(k);
    const evidence = new Map(docs(k).map((d) => [d.id, d]));
    const tasks = prompts(k)
      .filter((p) => p.is_active && ids.includes(p.id))
      .map((p) => {
        const brand = c.brands.find((b) => b.brand_id === p.target_brand_id);
        check(brand, "目标品牌已移除，请核对词库");
        check(
          p.origin_insight_ids.every((pk) => {
            const doc = evidence.get(pk);
            return (
              doc &&
              !doc.filter_reason &&
              doc.target_brands.includes(p.target_brand_id) &&
              doc.pain_point_category === p.pain_point_category
            );
          }),
          p.prompt_code + " 的证据已失效或移组，请按最新语料重新生成",
        );
        return {
          ...p,
          target_brand: brand.canonical_name,
          brand,
          competitors: c.brands.filter((x) => x !== brand).map((b) => b.canonical_name),
          official_domains: brand.official_domains,
        };
      });
    check(tasks.length && tasks.length === ids.length, "请选择已启用的问题");
    return {
      batch_id: id(),
      target_ai_platforms: platforms,
      run_config: { runs_per_prompt: repeats, language: "zh-CN" },
      tasks,
    };
  }
  return {
    config,
    save,
    categories,
    docs,
    raw,
    ingest,
    relabel,
    prompts,
    groups,
    drafts,
    publish,
    editPrompt,
    batch,
    yaml: (k) => stringify(config(k)),
  };
}
