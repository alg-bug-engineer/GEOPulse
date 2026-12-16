import { useEffect, useRef, useState } from "react";
import {
  Activity,
  PanelLeft,
  Layers,
  BookOpenText,
  MessagesSquare,
  Plug,
  Settings2,
  History,
  Moon,
  Sun,
  Plus,
  ArrowRight,
  ScanSearch,
  RefreshCw,
} from "lucide-react";
import { api, type Page, type Panel, type Filters, type State, type UI, download } from "./domain";
import { Overview, Corpus, Review } from "./Corpus";
import { Studio, Compose, Dispatch, Edit } from "./Studio";
import { Runs, Conversation, Jobs } from "./Runs";
import { Sources, Settings, ImportForm, NewCategory } from "./Settings";
import { Drawer } from "./ui";
const nav = [
  ["overview", "风险概览", Activity, "社区投诉集中在哪些问题，AI 回答中又出现了哪些风险？"],
  ["corpus", "用户语料", BookOpenText, "核对用户原话与上下文。人工确认后，自动处理会保留你的判断。"],
  ["studio", "提示词库", Layers, "从相同的用户诉求出发，对比避雷质疑、中性选品和正向推荐。"],
  ["runs", "对话与归因", MessagesSquare, "逐轮核对 AI 如何检索、引用和回应，区分风险提示与明确劝退。"],
  ["sources", "数据来源", Plug, "先试抓，再保存来源。定时更新读取最新一页，补采历史记录请用下一页。"],
  ["settings", "品牌与规则", Settings2, "按品类维护品牌映射、问题词表和处理规则。"],
  ["jobs", "任务记录", History, "按提交顺序在本机执行，重试前请核对平台是否已经收到问题。"],
] as const;
const titles = {
  doc: "复核用户语料",
  group: "合成评测问题",
  archive: "对话证据",
  edit: "编辑问题",
  dispatch: "启动真实采集",
  import: "导入语料",
  new: "新建品类",
};
export default function App() {
  const [s, set] = useState<State>();
  const [err, fail] = useState("");
  const [key, select] = useState("");
  const [page, setPage] = useState<Page>("overview");
  const [panel, open] = useState<Panel | null>(null);
  const [filters, setFilters] = useState<Filters>({});
  const [dark, theme] = useState(localStorage.theme === "dark");
  const [compact, collapse] = useState(false);
  const [msg, say] = useState("");
  const timer = useRef<number>(0);
  const version = useRef(0);
  function toast(text: string) {
    say(text);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => say(""), 4400);
  }
  function go(next: Page, f: Filters = {}) {
    open(null);
    setPage(next);
    setFilters(f);
    window.scrollTo(0, 0);
  }
  async function refresh() {
    const v = ++version.current;
    try {
      const x = await api<State>("state", { category: key });
      if (v === version.current) {
        set(x);
        fail("");
      }
    } catch (e) {
      fail(String(e));
    }
  }
  useEffect(() => {
    void refresh();
    const stream = new EventSource("/events");
    stream.onmessage = stream.onopen = () => void refresh();
    stream.onerror = () => fail("本地服务连接已断开，正在重新连接");
    return () => {
      version.current++;
      stream.close();
    };
  }, [key]);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.theme = dark ? "dark" : "light";
  }, [dark]);
  if (!s)
    return (
      <main>
        {err || "正在读取本地语料…"} <button onClick={refresh}>重新连接</button>
      </main>
    );
  const k = s.config.category_id;
  async function call<T>(op: string, data: object = {}): Promise<T> {
    try {
      const answer = await api<T>(op, { ...data, category: k });
      if (!["archive", "draft", "raw", "export", "csv", "batch", "preview", "replayPreview"].includes(op))
        await refresh();
      return answer;
    } catch (e) {
      toast(String(e));
      throw e;
    }
  }
  function change(value: string) {
    go("overview");
    select(value);
  }
  const ui: UI = { s, go, open, call, toast };
  const active = s.jobs.filter((j) => ["queued", "running"].includes(j.status)).length;
  const entry = nav.find((x) => x[0] === page)!;
  const ids = s.prompts.filter((p) => p.is_active).map((p) => p.id);
  const status = err || msg;
  const flash = status ? (
    <div role="status" className={"flash " + (err || msg.startsWith("Error") ? "bad" : "")}>
      {status}
    </div>
  ) : null;
  return (
    <div className={compact ? "layout compact" : "layout"}>
      <aside>
        <div className="logo">
          <i>
            <ScanSearch size={22} />
          </i>
          <b>
            BrandCiteLab<small>决策拦截研究室</small>
          </b>
        </div>
        <nav>
          {nav.map(([id, title, Icon], i) => (
            <div key={id}>
              {(i === 0 || i === 4) && <small>{i ? "管理" : "研究"}</small>}
              <button title={title} className={page === id ? "selected" : ""} onClick={() => go(id)}>
                <Icon />
                <span>{title}</span>
                {id === "corpus" && <em>{s.docs.length}</em>}
                {id === "studio" && <em>{s.prompts.length}</em>}
              </button>
            </div>
          ))}
        </nav>
        <footer>
          <i className="dot" />
          <span>本机工作区</span>
        </footer>
      </aside>
      <section className="workspace">
        <header className="line">
          <button className="icon" title="收起导航" onClick={() => collapse(!compact)}>
            <PanelLeft />
          </button>
          <select aria-label="当前品类" value={k} onChange={(e) => change(e.target.value)}>
            {s.categories.map((x) => (
              <option key={x.key} value={x.key}>
                {x.name}
              </option>
            ))}
          </select>
          <button title="新建品类" className="icon" onClick={() => open({ kind: "new" })}>
            <Plus />
          </button>
          <div className="grow" />
          <button className="icon" title="刷新" onClick={refresh}>
            <RefreshCw />
          </button>
          <button className="icon" title="切换主题" onClick={() => theme(!dark)}>
            {dark ? <Sun /> : <Moon />}
          </button>
          <button className="quiet" onClick={() => go("jobs")}>
            <i className={active ? "dot busy" : "dot"} />
            {active ? active + " 项任务" : "空闲"}
          </button>
          <button
            className="primary"
            onClick={() => (ids.length ? open({ kind: "dispatch", ids: [] }) : go("studio"))}
          >
            运行采集 <ArrowRight />
          </button>
        </header>
        <main key={k}>
          <div className="heading line between">
            <div>
              <h1>{entry[1]}</h1>
              <p>{entry[3]}</p>
            </div>
            {["overview", "corpus", "sources"].includes(page) && (
              <button onClick={() => open({ kind: "import" })}>
                <Plus /> 导入语料
              </button>
            )}
            {page === "runs" && (
              <div className="line">
                <button onClick={async () => download(k + "-evidence.csv", await call("csv"))}>
                  导出检索与引用 CSV
                </button>
                <button onClick={async () => download(k + "-archive.json", await call("export"))}>
                  导出完整归档
                </button>
              </div>
            )}
          </div>
          {page === "overview" ? (
            <Overview {...ui} />
          ) : page === "corpus" ? (
            <Corpus {...ui} f={filters} set={setFilters} />
          ) : page === "studio" ? (
            <Studio {...ui} />
          ) : page === "runs" ? (
            <Runs {...ui} />
          ) : page === "jobs" ? (
            <Jobs {...ui} />
          ) : page === "sources" ? (
            <Sources {...ui} />
          ) : (
            <Settings {...ui} />
          )}
        </main>
      </section>
      {panel ? (
        <Drawer title={titles[panel.kind]} close={() => open(null)}>
          {panel.kind === "doc" ? (
            <Review key={panel.id} {...ui} {...panel} />
          ) : panel.kind === "group" ? (
            <Compose {...ui} {...panel} />
          ) : panel.kind === "edit" ? (
            <Edit {...ui} {...panel} />
          ) : panel.kind === "dispatch" ? (
            <Dispatch {...ui} {...panel} />
          ) : panel.kind === "archive" ? (
            <Conversation {...ui} {...panel} />
          ) : panel.kind === "import" ? (
            <ImportForm {...ui} />
          ) : (
            <NewCategory {...ui} change={change} />
          )}
          {flash}
        </Drawer>
      ) : (
        flash
      )}
    </div>
  );
}
