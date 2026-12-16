import React, { useEffect, useState } from "react";
import type { CollectorCommand, CollectorPageId, CollectorState, CollectorTask } from "./types";
import { CollectorLayout } from "./components/CollectorLayout";
import { TaskDetailDrawer } from "./components/TaskDetailDrawer";
import { DashboardPage } from "./pages/DashboardPage";
import { SessionsPage } from "./pages/SessionsPage";
import { BatchesPage } from "./pages/BatchesPage";
import { QueueConsolePage } from "./pages/QueueConsolePage";
import { QuickProbePage } from "./pages/QuickProbePage";
import { ArchivesPage } from "./pages/ArchivesPage";
import { SettingsPage } from "./pages/SettingsPage";

export default function App() {
  const [state, setState] = useState<CollectorState | null>(null);
  const [page, setPage] = useState<CollectorPageId>("dashboard");
  const [dark, setDark] = useState(() => localStorage.getItem("collector_theme") === "dark");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [queueBatchFilter, setQueueBatchFilter] = useState<string>("all");
  const [probePlatform, setProbePlatform] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("collector_theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    const off = window.lab.listen((next) => setState(next));
    window.lab.send({ op: "init" });
    return () => off();
  }, []);

  const send = (cmd: CollectorCommand) => {
    window.lab.send(cmd);
  };

  if (!state) {
    return (
      <div className="min-h-screen grid place-items-center bg-[#F8FAFC] dark:bg-[#09090B] text-slate-600 dark:text-zinc-400 text-xs font-mono">
        正在初始化独立本地采集引擎与 SQLite 会话存储…
      </div>
    );
  }

  const drawerTask: CollectorTask | null = selectedTaskId
    ? [...state.replays,...state.tasks].find((t) => t.task_id === selectedTaskId) || null
    : null;

  return (
    <CollectorLayout
      state={state}
      page={page}
      onNavigate={setPage}
      onCommand={send}
      dark={dark}
      onToggleDark={() => setDark((d) => !d)}
    >
      {page === "dashboard" && (
        <DashboardPage
          state={state}
          onNavigate={setPage}
          onCommand={send}
          onSelectTask={(t) => setSelectedTaskId(t.task_id)}
        />
      )}
      {page === "sessions" && (
        <SessionsPage
          state={state}
          onCommand={send}
          onNavigate={setPage}
          onSelectProbePlatform={(p) => setProbePlatform(p)}
        />
      )}
      {page === "batches" && (
        <BatchesPage
          state={state}
          onCommand={send}
          onNavigate={setPage}
          onFilterByBatch={(bid) => setQueueBatchFilter(bid)}
        />
      )}
      {page === "queue" && (
        <QueueConsolePage
          state={state}
          initialBatchFilter={queueBatchFilter}
          onClearBatchFilter={() => setQueueBatchFilter("all")}
          onCommand={send}
          onSelectTask={(t) => setSelectedTaskId(t.task_id)}
        />
      )}
      {page === "quick-probe" && (
        <QuickProbePage
          state={state}
          initialPlatform={probePlatform}
          onCommand={send}
          onSelectTask={(t) => setSelectedTaskId(t.task_id)}
        />
      )}
      {page === "archives" && (
        <ArchivesPage
          state={state}
          onCommand={send}
          onSelectTask={(t) => setSelectedTaskId(t.task_id)}
        />
      )}
      {page === "settings" && <SettingsPage state={state} onCommand={send} />}

      <TaskDetailDrawer
        task={drawerTask}
        onClose={() => setSelectedTaskId(null)}
        onCommand={send}
      />
    </CollectorLayout>
  );
}
