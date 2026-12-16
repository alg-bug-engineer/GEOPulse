import { useEffect, useState, useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, X, ArrowUpRight } from "lucide-react";
import { pretty, label, type State } from "./domain";
export function Link({ url, children }: { url?: string; children: ReactNode }) {
  if (!url || !/^https?:\/\//i.test(url)) return <>{children}</>;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      {children} <ArrowUpRight size={13} />
    </a>
  );
}
export function Tag({ value }: { value: string }) {
  return <span className={"tag " + value}>{label(value)}</span>;
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Pager<T>({
  rows,
  render,
  size = 25,
}: {
  rows: T[];
  render: (part: T[]) => ReactNode;
  size?: number;
}) {
  const [page, set] = useState(0);
  const max = Math.max(0, Math.ceil(rows.length / size) - 1);
  const p = Math.min(page, max);
  if (!rows.length) return <Empty>暂无匹配记录</Empty>;
  return (
    <>
      {render(rows.slice(p * size, p * size + size))}
      {max > 0 && (
        <div className="line end">
          共 {rows.length} 条
          <button disabled={!p} onClick={() => set(p - 1)}>
            <ChevronLeft />
          </button>
          {p + 1} / {max + 1}
          <button disabled={p === max} onClick={() => set(p + 1)}>
            <ChevronRight />
          </button>
        </div>
      )}
    </>
  );
}
export function Json({ value, title = "原始数据" }: { value: unknown; title?: string }) {
  const [show, set] = useState(false);
  return (
    <details onToggle={(e) => set(e.currentTarget.open)}>
      <summary>{title}</summary>
      {show && <pre>{pretty(value)}</pre>}
    </details>
  );
}
export function Drawer({
  close,
  title,
  children,
}: {
  close: () => void;
  title: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      onClick={(e) => {
        if (e.target === dialog.current) close();
      }}
    >
      <div className="sheet">
        <div className="line between sheetTitle">
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function modelConsent(s: State) {
  const m = s.model;
  if (!m) return false;
  return confirm(
    "本次将把所选正文及品牌词库发送至 " +
      m.host +
      " 的 " +
      m.model +
      "。仅限可分享的语料。单次请求，输出上限 700 tokens。" +
      (m.priceIn && m.priceOut
        ? "输入 / 输出每百万 tokens 为 $" + m.priceIn + " / $" + m.priceOut
        : "未配置费用单价，可能产生费用。") +
      " 继续？",
  );
}
