import { useState, useEffect } from "react";
import { ArrowUpRight, LockKeyhole, Search, ArrowRight, ShieldAlert } from "lucide-react";
import { type UI, type Doc, type Filters, brand, pain, label, time, polarities, pct } from "./domain";
import { Pager, Empty, Link, Tag, Json, modelConsent } from "./ui";
const risky = (d: Doc) => ["mixed", "negative"].includes(d.sentiment_polarity);
const age = (d: Doc) => (Date.now() - Date.parse(d.published_at)) / 86400000;
const matches = (x: Doc, f: Filters) =>
  (!f.source || x.platform === f.source) &&
  (!f.days || age(x) <= f.days) &&
  (!f.pain || x.pain_point_category === f.pain) &&
  (!f.brand || x.target_brands.includes(f.brand)) &&
  (!f.status || x.review_status === f.status) &&
  (!f.min || x.severity_score >= f.min) &&
  (!f.sarcasm || x.is_sarcasm) &&
  (!f.sentiment || (f.sentiment === "risk" ? risky(x) : x.sentiment_polarity === f.sentiment)) &&
  (!f.query ||
    [x.title, x.body, x.specific_issue_zh, x.native_id]
      .join(" ")
      .toLowerCase()
      .includes(f.query.toLowerCase()));
export function Overview({ s, go, open }: UI) {
  const [f, set] = useState<Filters>({});
  const [decay, mode] = useState(true);
  const docs = s.docs.filter((d) => matches(d, f));
  const keep = docs.filter((x) => !x.filter_reason),
    bad = keep.filter(risky);
  const r = s.report;
  if (!s.docs.length)
    return (
      <section className="box empty">
        <ShieldAlert size={32} />
        <h2>从用户的真实评价开始</h2>
        <p>可抓取公开应用评论，或导入自有的投诉、问答和评价。先核对品牌映射，再生成对照问题。</p>
        <div className="line">
          <button onClick={() => go("settings")}>检查品牌词库</button>
          <button className="primary" onClick={() => go("sources")}>
            选择数据来源 <ArrowRight />
          </button>
        </div>
      </section>
    );
  const dims = s.config.pains.filter((p) => bad.some((x) => x.pain_point_category === p.key));
  const rows = s.config.brands.map((b) =>
    dims.map((p) => {
      const items = bad.filter(
        (x) => x.target_brands.includes(b.brand_id) && x.pain_point_category === p.key,
      );
      const score = items.reduce(
        (n, x) =>
          n +
          x.severity_score *
            (typeof x.metrics?.upvotes === "number" ? Math.log1p(Math.max(0, x.metrics.upvotes)) : 1) *
            (decay ? 2 ** (-Math.max(0, age(x) || 0) / 90) : 1),
        0,
      );
      return { score, n: items.length };
    }),
  );
  const max = Math.max(1, ...rows.flat().map((x) => x.score));
  const buckets = ["<30 天", "30–90 天", "90 天–1 年", "1–2 年", ">2 年", "未知"].map((t, i) => ({
    t,
    n: bad.filter((x) => [30, 90, 365, 730, Infinity, NaN].findIndex((d) => age(x) < d || isNaN(d)) === i)
      .length,
  }));
  const origins = Array.from(new Set(docs.map((d) => d.platform)));
  return (
    <>
      <div className="line tools">
        <select
          aria-label="时间范围"
          value={f.days || 0}
          onChange={(e) => set({ ...f, days: +e.target.value })}
        >
          <option value="0">全部时间</option>
          {[30, 90, 180, 365].map((x) => (
            <option key={x} value={x}>
              近 {x} 天
            </option>
          ))}
        </select>
        <select
          aria-label="数据来源"
          value={f.source}
          onChange={(e) => set({ ...f, source: e.target.value })}
        >
          <option value="">全部来源</option>
          {Array.from(new Set(s.docs.map((d) => d.platform))).map((x) => (
            <option key={x} value={x}>
              {label(x)}
            </option>
          ))}
        </select>
        <small>范围仅作用于语料统计</small>
      </div>
      <div className="box metrics">
        {(
          [
            ["原始语料", docs.length, "已按来源和正文去重", { tab: "raw" }],
            ["规则留存", keep.length, "留存率 " + pct(docs.length ? keep.length / docs.length : null), {}],
            ["负面与混合", bad.length, "按评价情感分类", { sentiment: "risk" }],
            [
              "高危反馈",
              bad.filter((x) => x.severity_score >= 4).length,
              "严重度 4–5 级",
              { min: 4, sentiment: "risk" },
            ],
            [
              "待复核",
              keep.filter((d) => !d.is_locked).length,
              "自动提取，尚未锁定",
              { status: "auto_pending" },
            ],
          ] as const
        ).map(([t, n, sub, q]) => (
          <button key={t} onClick={() => go("corpus", { ...f, ...q })}>
            <span>
              {t}
              <ArrowUpRight />
            </span>
            <strong className={t === "高危反馈" ? "red" : ""}>{n}</strong>
            <small>{sub}</small>
          </button>
        ))}
      </div>
      <section className="box">
        <div className="line between">
          <h2>品牌 × 痛点</h2>
          <div className="seg">
            {["近期加权", "不衰减"].map((t, i) => (
              <button key={t} className={decay === !i ? "on" : ""} onClick={() => mode(!i)}>
                {t}
              </button>
            ))}
          </div>
        </div>
        {!bad.length ? (
          <Empty>所选范围内没有负面或混合反馈</Empty>
        ) : (
          <div className="scroll">
            <table className="heat">
              <thead>
                <tr>
                  <th>品牌</th>
                  {dims.map((p) => (
                    <th key={p.key}>{p.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i}>
                    <th>{s.config.brands[i].canonical_name}</th>
                    {row.map(({ score, n }, j) => (
                      <td key={j}>
                        <button
                          title={n + " 条原文 · 风险分 " + score.toFixed(2)}
                          disabled={!n}
                          style={{
                            background: n
                              ? "color-mix(in srgb,var(--risk) " +
                                (9 + (score / max) * 88) +
                                "%,var(--panel))"
                              : "var(--soft)",
                            color: score / max > 0.56 ? "white" : undefined,
                          }}
                          onClick={() =>
                            go("corpus", {
                              ...f,
                              brand: s.config.brands[i].brand_id,
                              pain: dims[j].key,
                              sentiment: "risk",
                            })
                          }
                        >
                          {n || "–"}
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="line between">
          <small>数字为负面及混合反馈条数。点击查看原文。{decay ? "风险分按 90 天半衰期加权。" : ""}</small>
          <small className="legend">
            风险分低{" "}
            {[10, 25, 50, 75, 95].map((x) => (
              <i key={x} style={{ opacity: x / 100 }} />
            ))}{" "}
            高
          </small>
        </div>
      </section>
      <div className="split">
        <section className="box">
          <h2>负面反馈发布时间</h2>
          {buckets.map((b) => (
            <div className="bar" key={b.t}>
              {b.t}
              <i>
                <b style={{ width: pct(b.n / Math.max(1, bad.length)) }} />
              </i>
              <strong>{b.n}</strong>
            </div>
          ))}
          <div className="line">
            {origins.map((x) => (
              <button key={x} className="quiet" onClick={() => go("corpus", { ...f, source: x, tab: "raw" })}>
                {label(x)} · {docs.filter((d) => d.platform === x).length}
              </button>
            ))}
          </div>
        </section>
        <section className="box">
          <div className="line between">
            <h2>评测覆盖 · 全部时间</h2>
            <button className="link" onClick={() => go("runs")}>
              查看归因 <ArrowRight />
            </button>
          </div>
          <div className="line">
            {polarities.map((x) => (
              <span key={x}>
                <Tag value={x} /> {s.prompts.filter((p) => p.case_polarity === x).length}
              </span>
            ))}
          </div>
          <p>
            有效对话 {r.valid} 次 · 明确劝退 {r.avoid} 次 · 有引用记录 {r.withCitations} 次
          </p>
          {s.jobs
            .filter((j) => j.summary?.analysis)
            .slice(0, 3)
            .map((j) => (
              <button className="listline" key={j.id} onClick={() => open({ kind: "archive", id: j.id })}>
                <b>{label(j.input.platform)}</b>
                <span className="clip">{j.input.prompt.prompt_text}</span>
                <Tag value={j.summary!.analysis!.label} />
              </button>
            ))}
          {!r.valid && <button onClick={() => go("studio")}>从痛点生成评测问题</button>}
        </section>
      </div>
      <p className="notice">
        公开发言和投诉存在自选择偏差。风险分用于安排核查顺序，不能代表产品故障率或用户总体态度。
      </p>
    </>
  );
}
export function Corpus({ s, open, f, set, call, toast }: UI & { f: Filters; set: (f: Filters) => void }) {
  const [selected, choose] = useState<string[]>([]);
  const rows = s.docs.filter(
    (x) => (f.tab === "raw" || (f.tab === "trash" ? !!x.filter_reason : !x.filter_reason)) && matches(x, f),
  );
  const ids = rows.map((x) => x.id),
    checked = selected.filter((id) => ids.includes(id));
  const select = (key: keyof Filters, title: string, options: string[][]) => (
    <select
      aria-label={title}
      value={String(f[key] || "")}
      onChange={(e) => set({ ...f, [key]: e.target.value })}
    >
      <option value="">{title}</option>
      {options.map(([k, t]) => (
        <option key={k} value={k}>
          {t}
        </option>
      ))}
    </select>
  );
  async function batch(action: string) {
    const r = await call<{ changed: number; locked: number }>("review", { action, ids: checked });
    choose([]);
    toast("已处理 " + r.changed + " 条，跳过锁定 " + r.locked + " 条");
  }
  return (
    <section className="box">
      <div className="line between">
        <div className="seg">
          {[
            ["review", "打标校准"],
            ["raw", "原始语料"],
            ["trash", "回收站"],
          ].map(([key, t]) => (
            <button
              key={key}
              className={(f.tab || "review") === key ? "on" : ""}
              onClick={() => {
                set({ tab: key });
                choose([]);
              }}
            >
              {t}
            </button>
          ))}
        </div>
        <span>共 {rows.length} 条</span>
      </div>
      <div className="line">
        <label className="search">
          <Search />
          <input
            value={f.query || ""}
            placeholder="原文、摘要或原生 ID"
            onChange={(e) => set({ ...f, query: e.target.value })}
          />
        </label>
        {select(
          "brand",
          "全部品牌",
          s.config.brands.map((b) => [b.brand_id, b.canonical_name]),
        )}
        {select(
          "pain",
          "全部痛点",
          s.config.pains.map((p) => [p.key, p.label]),
        )}
        {select(
          "source",
          "全部来源",
          Array.from(new Set(s.docs.map((d) => d.platform))).map((t) => [t, label(t)]),
        )}
        {select("sentiment", "情感", [
          ["risk", "负面与混合"],
          ...["negative", "mixed", "neutral", "positive"].map((t) => [t, label(t)]),
        ])}
        {select(
          "min",
          "严重度",
          [2, 3, 4, 5].map((n) => [String(n), "≥ " + n + " 级"]),
        )}
        {select(
          "status",
          "复核状态",
          ["auto_pending", "human_verified", "discarded"].map((k) => [k, label(k)]),
        )}
        <label>
          <input
            type="checkbox"
            checked={!!f.sarcasm}
            onChange={(e) => set({ ...f, sarcasm: e.target.checked })}
          />{" "}
          反讽
        </label>
        <button onClick={() => set({ tab: f.tab })}>清空筛选{f.days ? " · 近 " + f.days + " 天" : ""}</button>
      </div>
      {checked.length > 0 && (
        <div className="line notice">
          已选 {checked.length} 项{" "}
          {["verify", "discard", "restore", "replay"].map((key, i) => (
            <button key={key} onClick={() => batch(key)}>
              {["批量确认", "废弃", "捞回待审", "重跑规则"][i]}
            </button>
          ))}
          <button
            onClick={() => {
              const g = s.groups.find((g) => checked.every((id) => g.ids.includes(id)));
              if (!g) return toast("请选择同品牌、同痛点的有效语料");
              open({ kind: "group", group: g, ids: checked });
            }}
          >
            生成问题
          </button>
        </div>
      )}
      <Pager
        key={JSON.stringify(f)}
        rows={rows}
        render={(part) => (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      aria-label="选择本页"
                      checked={part.every((d) => checked.includes(d.id))}
                      onChange={(e) => choose(e.target.checked ? part.map((d) => d.id) : [])}
                    />
                  </th>
                  <th>品牌 / 来源</th>
                  <th>用户原话</th>
                  <th>痛点</th>
                  <th>倾向</th>
                  <th>状态</th>
                </tr>
              </thead>
              <tbody>
                {part.map((x) => (
                  <tr key={x.id} onClick={() => open({ kind: "doc", id: x.id, list: ids })}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={checked.includes(x.id)}
                        onChange={(e) =>
                          choose(e.target.checked ? [...checked, x.id] : checked.filter((v) => v !== x.id))
                        }
                      />
                    </td>
                    <td>
                      {brand(s, x.target_brands[0])}
                      <small>
                        {label(x.platform)} · {x.published_at?.slice(0, 10) || "无日期"}
                      </small>
                    </td>
                    <td className="quote">
                      <button className="plain">
                        {(f.tab === "raw" ? x.body : x.evidence_quote || x.title).slice(0, 115)}
                      </button>
                    </td>
                    <td>{pain(s, x.pain_point_category)}</td>
                    <td>
                      <Tag value={x.sentiment_polarity} /> S{x.severity_score}
                    </td>
                    <td>
                      {x.is_locked && <LockKeyhole />} {label(x.filter_reason || x.review_status)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      />
    </section>
  );
}
export function Review({ s, id, list, open, call, toast }: UI & { id: string; list: string[] }) {
  const doc = s.docs.find((d) => d.id === id)!;
  const [d, set] = useState(doc),
    [raw, show] = useState<unknown>();
  const idx = list.indexOf(id);
  function move(i: number) {
    if (list[i]) open({ kind: "doc", id: list[i], list });
  }
  async function save(action: string) {
    await call("review", { action, ids: [id], patch: d });
    toast("已更新语料");
    if (idx + 1 < list.length) move(idx + 1);
    else open(null);
  }
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest("input,textarea,select"))
        return;
      if (e.key === "j") move(idx + 1);
      if (e.key === "k") move(idx - 1);
      if (e.key === "a") void save("verify");
      if (e.key === "x") void save("discard");
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });
  return (
    <>
      <div className="line">
        <button onClick={() => move(idx - 1)} disabled={!idx}>
          上一条 K
        </button>
        <span>
          {idx + 1} / {list.length}
        </span>
        <button onClick={() => move(idx + 1)} disabled={idx + 1 === list.length}>
          下一条 J
        </button>
        <Tag value={d.review_status} />
      </div>
      <div className="line">
        <Link url={d.source_url}>
          {label(d.platform)} {d.source_scope === "feed" ? "滚动列表" : "来源"}
        </Link>{" "}
        {time(d.published_at)} {d.metrics?.rating && d.metrics.rating + " 星"}
      </div>
      <small>原生 ID · {d.native_id}</small>
      {d.parent_context && <p>父帖 · {d.parent_context.title}</p>}
      <article>
        <b>{d.title}</b>
        <div className="prose">{d.body}</div>
      </article>
      {raw ? (
        <Json value={raw} title="查看未加工记录" />
      ) : (
        <button onClick={async () => show(await call("raw", { id }))}>加载原始 JSON</button>
      )}
      <p>
        {d.pipeline_version} · {d.brand_origin} · 命中 {d.matched_keywords.join(" / ") || "无关键词"}{" "}
        {d.filter_reason && " · " + label(d.filter_reason)}
      </p>
      <div className="fields">
        <label>
          目标品牌
          <select
            value={d.target_brands[0] || ""}
            onChange={(e) => set({ ...d, target_brands: [e.target.value] })}
          >
            <option value="">请选择</option>
            {s.config.brands.map((b) => (
              <option key={b.brand_id} value={b.brand_id}>
                {b.canonical_name}
              </option>
            ))}
          </select>
        </label>
        <label>
          痛点
          <select
            value={d.pain_point_category}
            onChange={(e) => set({ ...d, pain_point_category: e.target.value })}
          >
            {s.config.pains.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          情感
          <select
            value={d.sentiment_polarity}
            onChange={(e) => set({ ...d, sentiment_polarity: e.target.value })}
          >
            {["negative", "mixed", "positive", "neutral"].map((x) => (
              <option key={x} value={x}>
                {label(x)}
              </option>
            ))}
          </select>
        </label>
        <label>
          严重度
          <select value={d.severity_score} onChange={(e) => set({ ...d, severity_score: +e.target.value })}>
            {[1, 2, 3, 4, 5].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
      </div>
      <label>
        <input
          type="checkbox"
          checked={d.is_sarcasm}
          onChange={(e) => set({ ...d, is_sarcasm: e.target.checked })}
        />{" "}
        反讽
      </label>
      <label>
        痛点摘要
        <textarea
          value={d.specific_issue_zh}
          onChange={(e) => set({ ...d, specific_issue_zh: e.target.value })}
        />
      </label>
      <label>
        复核备注
        <textarea value={d.note || ""} onChange={(e) => set({ ...d, note: e.target.value })} />
      </label>
      <div className="line foot">
        {d.filter_reason ? (
          <button onClick={() => save("restore")}>捞回待审</button>
        ) : (
          <button onClick={() => save("discard")}>废弃 X</button>
        )}
        {s.model && !doc.is_locked && (
          <button
            onClick={async () => {
              if (modelConsent(s)) {
                await call("assist", { mode: "tag", ids: [id] });
                open(null);
                toast("模型打标完成，请复核");
              }
            }}
          >
            模型打标
          </button>
        )}
        <button className="primary" onClick={() => save("verify")}>
          保存并锁定 A
        </button>
      </div>
    </>
  );
}
