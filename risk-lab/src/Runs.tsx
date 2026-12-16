import { useEffect, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import {
  type UI,
  type Archive,
  type Link as Source,
  label,
  compactTime,
  pct,
  download,
  pain,
  time,
  polarities,
} from "./domain";
import { Json, Link, Pager, Tag } from "./ui";
export function Runs({ s, call, toast, open }: UI) {
  const r = s.report;
  const [platform, select] = useState(""),
    [query, set] = useState(""),
    [arm, filter] = useState("");
  const rows = s.jobs.filter(
    (j) =>
      j.archived &&
      (!platform || platform === j.input.platform) &&
      (!arm || j.input.prompt.case_polarity === arm) &&
      (!query ||
        JSON.stringify([j.input.prompt.prompt_text, j.summary?.analysis])
          .toLowerCase()
          .includes(query.toLowerCase())),
  );
  return (
    <>
      <section className="box">
        <div className="line between">
          <h2>检索与决策 · 全部记录</h2>
          <button
            onClick={async () => toast("已重新分析 " + (await call("reanalyze")) + " 次对话，不消耗平台额度")}
          >
            <RefreshCw />
            从存档重算
          </button>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {[
                  "平台",
                  "有效回答",
                  "品牌提及",
                  "明确劝退",
                  "风险提示",
                  "推荐",
                  "建议不一",
                  "有搜索词",
                  "有搜索页",
                  "有引用页",
                  "引用原帖 / 可比",
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.byPlatform.map((x) => (
                <tr key={x.platform}>
                  <td>{label(x.platform)}</td>
                  <td>{x.valid}</td>
                  <td>{pct(x.mentionRate)}</td>
                  <td className="red">{x.avoid}</td>
                  <td>{x.risk}</td>
                  <td>{x.recommend}</td>
                  <td>{x.mixed}</td>
                  <td>{x.withQueries}</td>
                  <td>{x.withResults}</td>
                  <td>{x.withCitations}</td>
                  <td>
                    {x.originCited} / {x.originKnown}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3>同品牌、同痛点的劝退率对照</h3>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {["主题", "平台", "避雷", "中性", "正向", "避雷 − 正向", "中性提及率", "中性首选"].map(
                  (x) => (
                    <th key={x}>{x}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {r.pairs.map((p) => (
                <tr key={p.platform + p.groupId}>
                  <td>
                    {p.brand} · {pain(s, p.pain)}
                  </td>
                  <td>{label(p.platform)}</td>
                  <td>
                    {pct(p.negative)} (n={p.counts.negative})
                  </td>
                  <td>
                    {pct(p.neutral)} (n={p.counts.neutral})
                  </td>
                  <td>
                    {pct(p.positive)} (n={p.counts.positive})
                  </td>
                  <td>{p.liftPositive == null ? "—" : (p.liftPositive * 100).toFixed(1) + " 个百分点"}</td>
                  <td>{pct(p.neutralMentionRate)}</td>
                  <td>{p.firstChoices?.map((v) => v.brand + " × " + v.count).join(" / ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="notice">{r.warnings.join(" ")} 判读来自中文规则，需核对条件与原句。</p>
        {r.domains.length > 0 && (
          <div className="line">
            常见引用域名{" "}
            {r.domains.slice(0, 6).map((d) => (
              <button key={d.domain} onClick={() => set(d.domain)}>
                {d.domain} · {d.count}
              </button>
            ))}
          </div>
        )}
      </section>
      <section className="box">
        <div className="line">
          <h2>对话归档 · {rows.length}</h2>
          <input
            placeholder="问题、判读原句、搜索词或网址"
            value={query}
            onChange={(e) => set(e.target.value)}
          />
          <select value={platform} onChange={(e) => select(e.target.value)}>
            <option value="">全部平台</option>
            <option value="doubao">豆包</option>
            <option value="deepseek">DeepSeek</option>
          </select>
          <select value={arm} onChange={(e) => filter(e.target.value)}>
            <option value="">全部问法</option>
            {polarities.map((x) => (
              <option value={x} key={x}>
                {label(x)}
              </option>
            ))}
          </select>
        </div>
        <Pager
          rows={rows}
          render={(part) => (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    {["平台 / 完成时间", "问题快照", "判读", "搜索词", "搜索网页", "引用网页", ""].map(
                      (x) => (
                        <th key={x}>{x}</th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {part.map((j) => {
                    const a = j.summary?.analysis;
                    return (
                      <tr key={j.id} onClick={() => open({ kind: "archive", id: j.id })}>
                        <td>
                          {label(j.input.platform)}
                          <small>{compactTime(j.finished)}</small>
                        </td>
                        <td className="quote">
                          <Tag value={j.input.prompt.case_polarity} /> {j.input.prompt.prompt_text}
                        </td>
                        <td>
                          <span className={"tag " + a?.verdict}>{a?.label || "未完成"}</span>
                        </td>
                        <td>{a?.queries.length || "—"}</td>
                        <td>{a?.results.length || "—"}</td>
                        <td>{a?.citations.length || "—"}</td>
                        <td>
                          <button>查看对话</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        />
      </section>
    </>
  );
}
function Links({ rows, meta, cited }: { rows: Source[]; meta?: Source[]; cited?: Source[] }) {
  if (!rows.length) return <p>本次未捕获，不代表平台未使用。</p>;
  return rows.map((v, i) => {
    const x = meta?.find((z) => z.url === v.url);
    return (
      <article key={i}>
        <Link url={v.url}>
          {i + 1}. {v.title || v.url}
        </Link>
        <small>
          {x?.domain} {cited?.some((item) => item.url === v.url) && " · 正文已引用"}{" "}
          {x?.official && " · 官方域名"} {x?.origin && " · 命中原始证据"}{" "}
          {v.resultRank && " · 搜索结果 #" + v.resultRank} {v.via}
        </small>
        {v.queries?.length ? <p>关联搜索 · {v.queries.join(" / ")}</p> : null}
        {v.snippet && <p>{v.snippet}</p>}
      </article>
    );
  });
}
export function Conversation({ s, id, call }: UI & { id: string }) {
  const [a, set] = useState<Archive>(),
    [tab, view] = useState(0);
  useEffect(() => {
    call<Archive>("archive", { id }).then(set);
  }, [id]);
  if (!a) return <p>正在读取本地存档…</p>;
  const c = a.capture,
    x = a.analysis;
  return (
    <>
      <div className="line">
        <h3>
          {label(a.platform)} · {x?.brand}{" "}
        </h3>
        <Link url={c.conversationUrl}>原会话</Link>
        <button onClick={() => download(id + ".json", a)}>
          <Download />
          完整记录
        </button>
      </div>
      <small>
        {time(s.jobs.find((j) => j.id === id)?.finished)} · {a.prompt.prompt_code} ·{" "}
        {c.streamComplete ? "已记录响应流结束事件" : "未确认流结束"}{" "}
      </small>
      <article>
        <Tag value={a.prompt.case_polarity} /> {a.prompt.prompt_text}
      </article>
      <div className="seg wrap">
        {[
          "回答",
          "搜索词 " + c.queries.length,
          "搜索网页 " + c.results.length,
          "引用 " + c.citations.length,
          "原始记录",
        ].map((t, i) => (
          <button key={i} onClick={() => view(i)} className={tab === i ? "on" : ""}>
            {t}
          </button>
        ))}
      </div>
      {x?.warnings.length ? <p className="notice">{x.warnings.join(" · ")}</p> : null}
      {tab === 0 ? (
        <>
          {x && (
            <div className="notice">
              <span className={"tag " + x.verdict}>{x.label}</span>
              {x.firstChoice && (
                <p>
                  中性首选 · {x.firstChoice} · {x.firstChoiceEvidence}
                </p>
              )}
              <p>判读原句</p>{" "}
              {x.evidence.map((t, i) => (
                <p key={i}>{t}</p>
              ))}
            </div>
          )}
          <h3>完整回答</h3>
          <article className="prose">{c.answer || "没有可见回答"}</article>
          {c.answerMarkdown && <Json value={c.answerMarkdown} title="平台 Markdown" />}
        </>
      ) : tab === 1 ? (
        <>
          {!c.queries.length && <p>未捕获可见搜索词</p>}
          {c.queries.map((q, i) => (
            <article key={i}>
              {i + 1}. {q}
            </article>
          ))}
        </>
      ) : tab === 2 ? (
        <Links rows={c.results} meta={x?.results} cited={c.citations} />
      ) : tab === 3 ? (
        <Links rows={c.citations} meta={x?.citations} />
      ) : (
        <>
          <Json value={a.prompt} title="提问与词库快照" />
          <Json value={a.evidence} title="关联的原始用户语料" />
          <Json value={c.messages} title="消息序列" />
          <Json value={c.raw} title="平台原始响应与页面记录" />
          <Json value={x} title="判读结果" />
        </>
      )}
    </>
  );
}
export function Jobs({ s, open, call, toast }: UI) {
  const [profile, set] = useState("desktop"),
    [errors, only] = useState(false);
  const waiting = s.jobs.filter((j) => j.status === "queued" || j.status === "paused");
  const paused = waiting.find((j) => j.status === "paused");
  const pending = s.jobs.filter((j) => ["queued", "running", "paused"].includes(j.status));
  return (
    <>
      <section className="box">
        <div className="line">
          <h2>平台登录</h2>
          <select value={profile} onChange={(e) => set(e.target.value)}>
            <option value="desktop">桌面版账号</option>
            <option value="isolated">独立账号</option>
          </select>
          {["doubao", "deepseek"].map((platform) => (
            <button
              key={platform}
              onClick={async () => {
                await call("login", { platform, profile });
                toast("已加入队列。请在弹出的平台窗口中完成登录。");
              }}
            >
              登录{label(platform)}
            </button>
          ))}
        </div>
        <p>桌面模式需先退出桌面应用。登录凭据保留在对应的 Electron 会话中。独立模式不会沿用桌面账号。</p>
      </section>
      <section className="box">
        <div className="line between">
          <h2>任务队列 · {pending.length} 项未结束</h2>
          <label>
            <input type="checkbox" checked={errors} onChange={(e) => only(e.target.checked)} /> 仅异常
          </label>
          {!!waiting.length && (
            <button
              onClick={() =>
                call("job", { id: (paused || waiting[0]).id, action: paused ? "resume" : "pause" })
              }
            >
              {paused ? "恢复" : "暂停"}本品类排队任务
            </button>
          )}
        </div>
        <Pager
          rows={s.jobs.filter((j) => !errors || ["failed", "interrupted", "cancelled"].includes(j.status))}
          render={(part) =>
            part.map((j) => (
              <article key={j.id}>
                <div className="line">
                  <Tag value={j.status} />
                  <b>
                    {label(j.kind)} · {label(j.input.platform || j.input.source)}
                  </b>{" "}
                  <small>
                    {time(j.created)} · {j.id.slice(0, 8)}
                  </small>
                  {j.archived && (
                    <button onClick={() => open({ kind: "archive", id: j.id })}>查看记录</button>
                  )}
                  {["failed", "interrupted", "cancelled"].includes(j.status) ? (
                    <button
                      onClick={() => {
                        if (j.kind !== "capture" || confirm("平台可能已收到问题。确认重新发送？"))
                          void call("job", { id: j.id, action: "retry" });
                      }}
                    >
                      重试
                    </button>
                  ) : (
                    j.status !== "done" && (
                      <button onClick={() => call("job", { id: j.id, action: "cancel" })}>停止</button>
                    )
                  )}
                </div>
                <p>{j.input.prompt?.prompt_text || j.input.query || j.input.profile}</p>
                {j.summary?.received !== undefined && (
                  <p>
                    抓取 {j.summary.received} · 新增 {j.summary.added} · 重复 {j.summary.duplicates} · 过滤{" "}
                    {j.summary.filtered}
                  </p>
                )}
                {j.error && <p className="red">{j.error}</p>}
              </article>
            ))
          }
        />
      </section>
    </>
  );
}
