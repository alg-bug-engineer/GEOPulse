import { useState, useEffect } from "react";
import { LockKeyhole, Download, Plus, Play } from "lucide-react";
import { type UI, type Group, type Prompt, brand, pain, label, polarities, download } from "./domain";
import { Pager, Tag, Empty, modelConsent, Link } from "./ui";
export function Studio({ s, open, go, call }: UI) {
  const [group, select] = useState(""),
    [type, filter] = useState(""),
    [checked, choose] = useState<string[]>([]),
    [query, search] = useState("");
  const rows = s.prompts.filter(
    (p) =>
      p.prompt_text.toLowerCase().includes(query.toLowerCase()) &&
      (!group || p.cluster_key === group) &&
      (!type || p.case_polarity === type),
  );
  const selected = rows.filter((p) => p.is_active && checked.includes(p.id)).map((p) => p.id);
  const active = rows.filter((p) => p.is_active).map((p) => p.id);
  if (!s.groups.length && !s.prompts.length)
    return (
      <div className="box empty">
        暂无有效痛点。请先导入评价并核对品牌。<button onClick={() => go("sources")}>添加来源</button>
      </div>
    );
  return (
    <div className="studio">
      <section className="box groups">
        <h2>
          痛点聚类 <small>按风险分排序</small>
        </h2>
        <button className={!group ? "group active" : "group"} onClick={() => select("")}>
          全部问题 <b>{s.prompts.length}</b>
        </button>
        {s.groups.map((g) => (
          <div className={"group " + (group === g.key ? "active" : "")} key={g.key}>
            <button className="plain" onClick={() => select(g.key)}>
              <strong>
                {brand(s, g.brand)} · {pain(s, g.pain)}
              </strong>
              <small>
                {g.ids.length} 条语料 · 风险分 {g.risk} ·{" "}
                {s.prompts.filter((p) => p.cluster_key === g.key).length} 题
              </small>
            </button>
            <button title="合成问题" onClick={() => open({ kind: "group", group: g })}>
              <Plus />
            </button>
          </div>
        ))}
      </section>
      <section className="box">
        <div className="line between">
          <h2>评测问题 · {rows.length}</h2>
          <select value={type} onChange={(e) => filter(e.target.value)}>
            <option value="">全部问法</option>
            {polarities.map((x) => (
              <option key={x} value={x}>
                {label(x)}
              </option>
            ))}
          </select>
        </div>
        <div className="line">
          <label>
            <input
              type="checkbox"
              checked={!!active.length && selected.length === active.length}
              onChange={(e) => choose(e.target.checked ? active : [])}
            />{" "}
            全选已启用
          </label>
          <button
            disabled={!selected.length}
            className="primary"
            onClick={() => open({ kind: "dispatch", ids: selected })}
          >
            <Play /> 采集或导出 · {selected.length}
          </button>
        </div>
        {!rows.length ? (
          <Empty>点击痛点旁的 ＋ 生成带原文证据的提问。</Empty>
        ) : (
          <Pager
            rows={rows}
            render={(part) =>
              part.map((p) => (
                <article key={p.id}>
                  <div className="line">
                    <input
                      type="checkbox"
                      aria-label="选择问题"
                      disabled={!p.is_active}
                      checked={selected.includes(p.id)}
                      onChange={(e) =>
                        choose(e.target.checked ? [...checked, p.id] : checked.filter((x) => x !== p.id))
                      }
                    />
                    <Tag value={p.case_polarity} />
                    {brand(s, p.target_brand_id)} · {pain(s, p.pain_point_category)}
                    {p.is_locked && <LockKeyhole />}
                  </div>
                  <button className="plain text" onClick={() => open({ kind: "edit", p })}>
                    {p.prompt_text}
                  </button>
                  <div className="line between">
                    <small>
                      {label(p.intent_type)} · {p.origin_insight_ids.length} 条证据 · 已采集{" "}
                      {s.jobs.filter((j) => j.input.prompt?.id === p.id && j.status === "done").length} 次
                    </small>
                    <div className="line">
                      <button
                        onClick={() => call("prompt", { id: p.id, patch: { is_active: !p.is_active } })}
                      >
                        {p.is_active ? "停用" : "启用"}
                      </button>
                      <button onClick={() => open({ kind: "edit", p })}>详情</button>
                      <button disabled={!p.is_active} onClick={() => open({ kind: "dispatch", ids: [p.id] })}>
                        采集
                      </button>
                    </div>
                  </div>
                </article>
              ))
            }
          />
        )}
      </section>
    </div>
  );
}
export function Compose({ s, group, ids, call, open, go, toast }: UI & { group: Group; ids?: string[] }) {
  const evidence = s.docs
    .filter((d) => group.ids.includes(d.id))
    .sort((a, b) => b.severity_score - a.severity_score);
  const [selected, choose] = useState(ids?.slice(0, 5) || evidence.slice(0, 5).map((x) => x.id));
  const [drafts, set] = useState<Prompt[]>([]),
    [picks, pick] = useState<string[]>([]);
  useEffect(() => {
    let current = true;
    set([]);
    if (selected.length)
      call<Prompt[]>("draft", { key: group.key, ids: selected }).then((x) => {
        if (current) {
          set(x);
          pick(x.slice(0, 3).map((p) => p.id));
        }
      });
    return () => {
      current = false;
    };
  }, [selected]);
  function update(id: string, text: string) {
    set((prev) => prev.map((p) => (p.id === id ? { ...p, prompt_text: text } : p)));
  }
  async function publish() {
    const edits = drafts
      .filter((p) => picks.includes(p.id))
      .map(({ id, prompt_text }) => ({ id, prompt_text }));
    const rows = await call<Prompt[]>("publish", { key: group.key, ids: selected, edits });
    toast("新增 " + rows.length + " 题，跳过重复 " + (edits.length - rows.length) + " 题");
    open(null);
    go("studio");
  }
  return (
    <>
      <h3>
        {brand(s, group.brand)} · {pain(s, group.pain)}
      </h3>
      <p>选择 1–5 条原始证据。调整证据将重新生成草稿。请检查问题是否含隐私或未经证实的断言。</p>
      <div className="choices">
        {evidence.map((d) => (
          <label key={d.id}>
            <input
              type="checkbox"
              checked={selected.includes(d.id)}
              disabled={!selected.includes(d.id) && selected.length >= 5}
              onChange={(e) =>
                choose(e.target.checked ? [...selected, d.id] : selected.filter((x) => x !== d.id))
              }
            />{" "}
            <Tag value={d.sentiment_polarity} /> {d.evidence_quote || d.body}
          </label>
        ))}
      </div>
      {drafts.map((d) => (
        <div key={d.id} className="stack">
          <div className="line">
            <input
              type="checkbox"
              checked={picks.includes(d.id)}
              onChange={(e) => pick(e.target.checked ? [...picks, d.id] : picks.filter((x) => x !== d.id))}
            />
            <Tag value={d.case_polarity} />
            {label(d.intent_type)} · {d.origin_insight_ids.length} 条证据
            {s.model && (
              <button
                onClick={async () => {
                  if (modelConsent(s)) {
                    const r = await call<{ output: { prompt_text: string } }>("assist", {
                      mode: "rewrite",
                      ids: d.origin_insight_ids,
                      prompt: d.prompt_text,
                    });
                    update(d.id, r.output.prompt_text);
                  }
                }}
              >
                模型改写
              </button>
            )}
          </div>
          <textarea rows={4} value={d.prompt_text} onChange={(e) => update(d.id, e.target.value)} />
        </div>
      ))}
      <div className="line foot">
        <button className="primary" disabled={!drafts.length || !picks.length} onClick={publish}>
          保存 {picks.length} 题至词库
        </button>
      </div>
    </>
  );
}
export function Edit({ s, p, call, open }: UI & { p: Prompt }) {
  const [text, set] = useState(p.prompt_text);
  async function save(patch: object) {
    await call("prompt", { id: p.id, patch });
    open(null);
  }
  return (
    <>
      <div className="line">
        <Tag value={p.case_polarity} />
        {p.prompt_code} · {p.generation_method}
      </div>
      <textarea rows={6} value={text} disabled={p.is_locked} onChange={(e) => set(e.target.value)} />
      <div className="line">
        <button onClick={() => save({ is_locked: !p.is_locked })}>{p.is_locked ? "解锁" : "锁定"}</button>
        <button className="primary" disabled={p.is_locked} onClick={() => save({ prompt_text: text })}>
          保存修改
        </button>
      </div>
      <h3>原始证据</h3>
      {p.origin_insight_ids.map((id) => {
        const d = s.docs.find((d) => d.id === id);
        return d ? (
          <article key={id}>
            <Link url={d.source_url}>
              {label(d.platform)} · {d.native_id}
            </Link>
            <p>{d.body}</p>
          </article>
        ) : null;
      })}
    </>
  );
}
export function Dispatch({ s, ids, go, call, toast }: UI & { ids: string[] }) {
  const [selected, choose] = useState(ids),
    [platforms, set] = useState(["doubao", "deepseek"]),
    [n, count] = useState(1),
    [profile, session] = useState("desktop"),
    [busy, wait] = useState(false);
  const opts = { platforms, repeats: n, ids: selected, profile };
  const total = selected.length * n * platforms.length;
  async function submit() {
    wait(true);
    try {
      await call("dispatch", opts);
      toast("已入队 " + total + " 次对话");
      go("jobs");
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className="line">
        {["doubao", "deepseek"].map((x) => (
          <label key={x}>
            <input
              type="checkbox"
              checked={platforms.includes(x)}
              onChange={(e) => set(e.target.checked ? [...platforms, x] : platforms.filter((y) => y !== x))}
            />{" "}
            {label(x)}
          </label>
        ))}
        <select value={n} onChange={(e) => count(+e.target.value)}>
          {[1, 2, 3, 4, 5].map((i) => (
            <option key={i} value={i}>
              每题 {i} 次
            </option>
          ))}
        </select>
        <select value={profile} onChange={(e) => session(e.target.value)}>
          <option value="desktop">桌面版登录态</option>
          <option value="isolated">独立登录态</option>
        </select>
      </div>
      <p>
        仅发送勾选的问题，每次新建会话。使用桌面版账号前请退出桌面应用。需要登录时，在任务记录页打开登录窗口。
      </p>
      <div className="choices tall">
        {s.prompts
          .filter((p) => p.is_active)
          .map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={selected.includes(p.id)}
                onChange={(e) =>
                  choose(e.target.checked ? [...selected, p.id] : selected.filter((v) => v !== p.id))
                }
              />{" "}
              <Tag value={p.case_polarity} /> {p.prompt_text}
            </label>
          ))}
      </div>
      <div className="notice">
        共 {total}{" "}
        次真实对话，使用平台网页额度。运行后会保存问答、可观测搜索过程和引用，并在平台账号留下记录。每批上限
        60 次。
      </div>
      <div className="line foot">
        <button
          disabled={!total}
          onClick={async () => download("task_batch.json", await call("batch", opts))}
        >
          <Download />
          仅导出任务包
        </button>
        <button className="primary" disabled={busy || !total || total > 60} onClick={submit}>
          确认发送 {total} 次
        </button>
      </div>
    </>
  );
}
