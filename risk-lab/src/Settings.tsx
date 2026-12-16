import { useState } from "react";
import { Download, Plus } from "lucide-react";
import { type UI, type Doc, type Config, label, time, download } from "./domain";
import { Json } from "./ui";
const examples: Record<string, string> = {
  appstore: "cn:452186370",
  github: "repo:CherryHQ/cherry-studio 失败",
  reddit: "EcoFlow warranty",
  youtube: "EcoFlow battery",
  google_paa: "百度地图 广告",
  apify: "",
};
const keys: Record<string, string> = {
  reddit: "REDDIT_ACCESS_TOKEN",
  youtube: "YOUTUBE_API_KEY",
  google_paa: "SERPER_API_KEY",
  apify: "APIFY_TOKEN",
};
function Interval({ v, set }: { v: number; set: (v: number) => void }) {
  return (
    <select aria-label="更新周期" value={v} onChange={(e) => set(+e.target.value)}>
      {[0, 1, 6, 12, 24, 168].map((h) => (
        <option key={h} value={h}>
          {h ? "每 " + h + " 小时" : "仅手动"}
        </option>
      ))}
    </select>
  );
}
export function Sources({ s, call, go, toast }: UI) {
  const [source, select] = useState("appstore"),
    [query, input] = useState("cn:" + (s.config.brands[0]?.app_ids[0] || "")),
    [limit, count] = useState(50),
    [interval, schedule] = useState(0),
    [preview, show] = useState<Doc[]>(),
    [busy, wait] = useState(false);
  async function run(test: boolean) {
    wait(true);
    try {
      if (test) {
        const docs = await call<Doc[]>("preview", { source, query });
        show(docs);
        toast("试抓到 " + docs.length + " 条，未入库");
      } else {
        await call("feed", { source, query, limit, interval });
        go("jobs");
      }
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <section className="box">
        <h2>公开语料采集</h2>
        <div className="line">
          <select
            aria-label="来源类型"
            value={source}
            onChange={(e) => {
              select(e.target.value);
              input(examples[e.target.value]);
              show(undefined);
            }}
          >
            {Object.keys(examples).map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
          <input
            className="grow"
            placeholder={source === "apify" ? "17 位 Dataset ID" : examples[source]}
            value={query}
            onChange={(e) => {
              input(e.target.value);
              show(undefined);
            }}
          />
          <label>
            上限{" "}
            <input type="number" min="1" max="50" value={limit} onChange={(e) => count(+e.target.value)} />
          </label>
          <Interval v={interval} set={schedule} />
          <button disabled={busy} onClick={() => run(true)}>
            试抓 5 条
          </button>
          <button className="primary" disabled={busy} onClick={() => run(false)}>
            保存并抓取
          </button>
        </div>
        {source === "appstore" ? (
          <>
            <p>
              格式为国家代码与应用 ID，例如 cn:452186370。按应用 ID
              关联目标品牌。评论页滚动更新，使用本地快照核对原文。
            </p>
            <div className="line">
              {s.config.brands.flatMap((b) =>
                b.app_ids.map((a) => (
                  <button
                    key={a}
                    onClick={() => {
                      input("cn:" + a);
                      show(undefined);
                    }}
                  >
                    {b.canonical_name} · {a}
                  </button>
                )),
              )}
            </div>
          </>
        ) : (
          <p>
            {source === "apify" ? (
              <>
                填写{" "}
                <a href="https://console.apify.com/storage/datasets" target="_blank" rel="noreferrer">
                  Apify 数据集
                </a>{" "}
                的 ID。按最新顺序读取已有结果，不启动 Actor。
              </>
            ) : (
              "输入搜索关键词。"
            )}
            {keys[source] &&
              (s.configuredSources[source] ? "已配置凭据。" : "尚未配置 " + keys[source] + "。")}
            {keys[source] && "试抓也可能消耗接口额度。"}
            {source === "youtube" && " 以 video: 加视频 ID 抓评论。"}
            {source === "reddit" && " 以 post:t3_ 加帖子 ID 抓主帖和评论。"}
          </p>
        )}
        {preview && <Json value={preview} title={"试抓预览 · " + preview.length + " 条"} />}
      </section>
      <section className="box">
        <h2>已保存的数据源</h2>
        {s.feeds.length === 0 && <p>尚未保存来源。手动导入不会创建定时任务。</p>}
        {s.feeds.map((f) => (
          <article key={f.id}>
            <div className="line">
              <b>
                {label(f.source)} · {f.query}
              </b>
              <span>每次 {f.limit} 条</span>
              <div className="grow" />
              <Interval
                v={f.interval_hours}
                set={(interval) => void call("schedule", { id: f.id, interval })}
              />
              <button
                disabled={!f.cursor}
                onClick={async () => {
                  await call("fetch", { id: f.id, more: true });
                  toast("已加入队列");
                }}
              >
                下一页
              </button>
              <button
                onClick={async () => {
                  await call("fetch", { id: f.id });
                  toast("已加入队列");
                }}
              >
                抓取最新
              </button>
            </div>
            <small>
              上次成功 {time(f.last_at)} · 下次 {time(f.next_at)}
            </small>
          </article>
        ))}
      </section>
    </>
  );
}
export function ImportForm({ call, go, toast }: UI) {
  const [text, input] = useState(""),
    [url, link] = useState(""),
    [format, select] = useState("plain");
  async function submit() {
    let docs;
    try {
      docs =
        format === "json"
          ? JSON.parse(text)
          : format === "jsonl"
            ? text
                .split(/\r?\n/)
                .filter(Boolean)
                .map((x) => JSON.parse(x))
            : text
                .split(/\n\s*\n/)
                .filter((x) => x.trim())
                .map((body) => ({ body, source_url: url }));
    } catch {
      return toast("Error · 请检查 JSON 语法");
    }
    const r = await call<{ added: number; duplicates: number; filtered: number }>("ingest", { docs });
    go("corpus", { tab: "raw" });
    toast("新增 " + r.added + " 条，重复 " + r.duplicates + " 条，过滤 " + r.filtered + " 条");
  }
  return (
    <>
      <p>
        粘贴用户原话，或选择本地文件。纯文本以空行分段。JSON 记录可包含
        body、title、platform、native_id、source_url、published_at 和 metrics。请先清除个人敏感信息。
      </p>
      <select value={format} onChange={(e) => select(e.target.value)}>
        <option value="plain">纯文本</option>
        <option value="json">JSON 数组</option>
        <option value="jsonl">JSONL</option>
      </select>
      <input
        type="file"
        accept=".txt,.json,.jsonl"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file) {
            select(file.name.endsWith("jsonl") ? "jsonl" : file.name.endsWith("json") ? "json" : "plain");
            input(await file.text());
          }
        }}
      />
      {format === "plain" && (
        <input value={url} placeholder="原帖网址（选填）" onChange={(e) => link(e.target.value)} />
      )}
      <textarea
        rows={12}
        placeholder="请包含品牌、使用场景和具体诉求"
        value={text}
        onChange={(e) => input(e.target.value)}
      />
      <button className="primary" disabled={!text.trim()} onClick={submit}>
        导入并清洗
      </button>
    </>
  );
}
export function NewCategory({ s, call, change }: UI & { change: (v: string) => void }) {
  const [key, id] = useState(""),
    [name, title] = useState(""),
    [brand, set] = useState(""),
    [scenario, scene] = useState("");
  return (
    <>
      <label>
        品类 ID
        <input value={key} onChange={(e) => id(e.target.value)} placeholder="如 portable_power" />
      </label>
      <label>
        品类名称
        <input value={name} onChange={(e) => title(e.target.value)} />
      </label>
      <label>
        使用场景
        <input value={scenario} onChange={(e) => scene(e.target.value)} placeholder="如 露营供电" />
      </label>
      <label>
        目标品牌
        <input value={brand} onChange={(e) => set(e.target.value)} />
      </label>
      <p>创建时沿用当前规则与痛点词表，可在品牌与规则中调整或导入 YAML。</p>
      <button
        className="primary"
        onClick={async () =>
          change(
            await call<string>("config", {
              create: true,
              config: {
                ...s.config,
                category_id: key,
                category_name_zh: name,
                scenario: scenario || name,
                brands: [{ brand_id: "brand_1", canonical_name: brand }],
              },
            }),
          )
        }
      >
        创建并切换
      </button>
    </>
  );
}
export function Settings({ s, call, toast }: UI) {
  const [yaml, text] = useState(s.yaml),
    [config, set] = useState<Config>(s.config),
    [advanced, mode] = useState(false);
  async function save() {
    await call("config", advanced ? { yaml } : { config });
    const fresh = await call<typeof s>("state");
    set(fresh.config);
    text(fresh.yaml);
    toast("词库和规则已保存。需要时可重跑已有语料。");
  }
  async function replay() {
    const ids = s.docs.map((d) => d.id);
    const x = await call<{ locked: number; changed: number; filtered: number }>("replayPreview", { ids });
    if (
      confirm(
        "使用已保存的规则重新处理 " +
          x.changed +
          " 条，将过滤 " +
          x.filtered +
          " 条，跳过 " +
          x.locked +
          " 条锁定记录。确认？",
      )
    ) {
      await call("review", { action: "replay", ids });
      toast("重算完成");
    }
  }
  return (
    <>
      <section className="box">
        <div className="line between">
          <h2>品类词库</h2>
          <div className="line">
            <button
              onClick={() => {
                mode(!advanced);
                text(s.yaml);
                set(s.config);
              }}
            >
              {advanced ? "切换表单" : "编辑 YAML"}
            </button>
            <button onClick={() => download(s.config.category_id + ".yaml", s.yaml)}>
              <Download />
              导出已保存配置
            </button>
          </div>
        </div>
        {advanced ? (
          <>
            <input
              type="file"
              accept=".yaml,.yml,.json"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) text(await f.text());
              }}
            />
            <textarea className="mono" rows={24} value={yaml} onChange={(e) => text(e.target.value)} />
          </>
        ) : (
          <>
            <div className="fields">
              <label>
                品类名称
                <input
                  value={config.category_name_zh}
                  onChange={(e) => set({ ...config, category_name_zh: e.target.value })}
                />
              </label>
              <label>
                使用场景
                <input
                  value={config.scenario}
                  onChange={(e) => set({ ...config, scenario: e.target.value })}
                />
              </label>
            </div>
            {config.brands.map((b, i) => (
              <article key={i}>
                <div className="fields">
                  {(
                    [
                      "brand_id",
                      "canonical_name",
                      "aliases",
                      "product_lines",
                      "official_domains",
                      "app_ids",
                    ] as const
                  ).map((k, j) => (
                    <label key={k}>
                      {["品牌 ID", "名称", "别名", "产品型号", "官方域名", "App Store ID"][j]}
                      <input
                        disabled={j === 0 && !!s.config.brands[i]}
                        value={Array.isArray(b[k]) ? (b[k] as string[]).join(",") : b[k]}
                        onChange={(e) =>
                          set({
                            ...config,
                            brands: config.brands.map((v, n) =>
                              n !== i
                                ? v
                                : {
                                    ...v,
                                    [k]:
                                      j > 1
                                        ? e.target.value
                                          ? e.target.value.split(/[,，]/)
                                          : []
                                        : e.target.value,
                                  },
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              </article>
            ))}
            <button
              onClick={() =>
                set({
                  ...config,
                  brands: [
                    ...config.brands,
                    {
                      brand_id: "",
                      canonical_name: "",
                      aliases: [],
                      app_ids: [],
                      product_lines: [],
                      official_domains: [],
                    },
                  ],
                })
              }
            >
              <Plus /> 添加品牌
            </button>
            <h3>规则清洗</h3>
            <div className="line">
              <label>
                最短字符数{" "}
                <input
                  type="number"
                  value={config.min_length}
                  onChange={(e) => set({ ...config, min_length: +e.target.value })}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={config.inherit_parent}
                  onChange={(e) => set({ ...config, inherit_parent: e.target.checked })}
                />{" "}
                继承单品牌父帖
              </label>
            </div>
            <label>
              黑名单词（逗号分隔）
              <input
                value={config.blacklist.join(",")}
                onChange={(e) =>
                  set({ ...config, blacklist: e.target.value ? e.target.value.split(/[,，]/) : [] })
                }
              />
            </label>
            <p>列表用逗号分隔。痛点分类及种子词可通过 YAML 编辑。切换模式会放弃尚未保存的修改。</p>
          </>
        )}
        <div className="line">
          <button className="primary" onClick={save}>
            保存配置
          </button>
          <button disabled={!s.docs.length} onClick={replay}>
            预演并重跑已保存规则
          </button>
        </div>
      </section>
      <section className="box">
        <h2>模型辅助</h2>
        <p>
          {s.model
            ? s.model.model + " · " + s.model.host
            : "未配置。当前使用本地规则和模板，可通过 RISK_LLM_URL 和 RISK_LLM_MODEL 启用单条语义打标与提示词改写。"}
        </p>
        {s.usage.map((u, i) => (
          <p key={i}>
            {time(u.created)} · {u.mode} · {u.model} · {u.usage?.total_tokens ?? "—"} tokens ·{" "}
            {u.usd == null ? "未计价" : "$" + u.usd.toFixed(6)}
          </p>
        ))}
      </section>
    </>
  );
}
