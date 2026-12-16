export type CollectorPageId =
  | "dashboard"
  | "sessions"
  | "batches"
  | "queue"
  | "quick-probe"
  | "archives"
  | "settings";

export interface PlatformMeta {
  key: string;
  name: string;
  displayName: string;
  host: string;
  url: string;
  sseUrlPatterns: string[];
  region: "zh-CN" | "en-US";
}

export interface CollectorSettings {
  gateway_url: string;
  gateway_token: string;
  has_gateway_token: boolean;
  profile: "isolated" | "desktop";
  auto_submit: boolean;
  worker_id: string;
  delay_ms: number;
  show_window: boolean;
  queue_paused: boolean;
}

export interface CollectorAccount {
  platform: string;
  profile: "isolated" | "desktop";
  status: string;
  checked_at: string | null;
  error: string | null;
  enabled: boolean;
  ready_count: number;
  running_count: number;
  done_count: number;
  failed_count: number;
  avg_duration_ms: number | null;
}

export interface CitedSourceItem {
  rank?: number;
  url: string;
  title?: string;
  snippet?: string;
  domain?: string;
  is_official_domain?: boolean;
  matches_origin_evidence?: boolean;
  result_rank?: number;
  via?: string;
  cite_type?: string;
}

export interface CaptureResult {
  task_id: string;
  claim_token?: string;
  batch_id: string;
  prompt_id?: string;
  prompt_code?: string;
  prompt_text?: string;
  ai_platform: string;
  run_index: number;
  collected_at: string;
  conversation_url?: string;
  raw_answer_markdown: string;
  thinking_text?: string;
  search_summary?: string;
  search_queries: string[];
  retrieved_results: CitedSourceItem[];
  cited_sources: CitedSourceItem[];
  stream_complete: boolean;
  warnings: string[];
  raw_archive?: unknown;
}

export interface PromptSnapshot {
  task_id?: string;
  batch_id?: string;
  prompt_id?: string;
  prompt_code?: string;
  prompt_text: string;
  prompt_text_zh?: string;
  case_polarity?: string;
  intent_type?: string;
  persona_level?: string;
  pain_point_category?: string;
  target_brand?: string;
  competitors?: string[];
  official_domains?: string[];
  origin_evidence_urls?: string[];
}

export type TaskStatus =
  | "ready"
  | "queued"
  | "running"
  | "paused"
  | "done"
  | "failed"
  | "interrupted"
  | "cancelled";

export interface CollectorTask {
  task_id: string;
  batch_id: string;
  batch_name: string;
  source_mode: "gateway" | "file" | "probe" | string;
  ai_platform: string;
  profile: "isolated" | "desktop";
  run_index: number;
  prompt_snapshot: PromptSnapshot;
  claim_token: string | null;
  status: TaskStatus;
  submitted: boolean;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  capture: CaptureResult | null;
}

export interface GatewayStatus {
  pending_count: number;
  claimed_count: number;
  running_count: number;
  assessed_count: number;
  last_claim_at?: string | null;
}

export interface GatewayBatch {
  batch_id: string;
  batch_name: string;
  category_id: string;
  category_name: string;
  total_tasks: number;
  pending_count: number;
  completed_count?: number;
  target_ai_platforms: string[];
  created_at?: string;
}

export interface LiveRunnerState {
  busy: boolean;
  queue_paused: boolean;
  active_task_id: string | null;
  active_platform: string | null;
  active_prompt: string | null;
  started_at: string | null;
}

export interface CollectorLog {
  id: number;
  ts: string;
  level: "info" | "warn" | "error" | "success" | string;
  scope: string;
  task_id: string | null;
  platform: string | null;
  message: string;
}

export interface CollectorState {
  dbPath: string;
  platforms: string[];
  platformMeta: Record<string, PlatformMeta>;
  settings: CollectorSettings;
  accounts: CollectorAccount[];
  tasks: CollectorTask[];
  replays: CollectorTask[];
  liveRunner: LiveRunnerState;
  gatewayStatus: GatewayStatus | null;
  gatewayBatches: GatewayBatch[];
  gatewayLatencyMs: number | null;
  gatewayCheckedAt: string | null;
  gatewayError: string;
  logs: CollectorLog[];
}

export type CollectorCommand =
  | { op: "init" }
  | { op: "refresh_gateway" }
  | { op: "ping_gateway" }
  | {
      op: "configure";
      gateway_url?: string;
      gateway_token?: string;
      clear_token?: boolean;
      profile?: "isolated" | "desktop";
      auto_submit?: boolean;
      worker_id?: string;
      delay_ms?: number;
      show_window?: boolean;
      log_ping?: boolean;
    }
  | { op: "claim_gateway"; batch_id?: string | null; platforms?: string[]; limit?: number }
  | { op: "import_dialog" }
  | { op: "import_file"; content: string }
  | { op: "export_dialog"; ids?: string[] | null; json?: string; defaultName?: string }
  | { op: "push_gateway"; ids?: string[] | null }
  | { op: "repush_tasks"; ids: string[] }
  | { op: "inspect_account"; platform: string; profile?: "isolated" | "desktop" }
  | { op: "inspect_all_accounts"; platforms?: string[]; profile?: "isolated" | "desktop" }
  | { op: "login_account"; platform: string; profile?: "isolated" | "desktop" }
  | { op: "toggle_platform"; platform: string; profile?: "isolated" | "desktop"; enabled: boolean }
  | { op: "toggle_queue_pause"; paused: boolean }
  | {
      op: "quick_probe";
      prompt_text: string;
      platforms: string[];
      target_brand?: string;
      competitors?: string[];
      official_domains?: string[];
      origin_evidence_urls?: string[];
      case_polarity?: string;
      auto_start?: boolean;
      show_window?: boolean;
    }
  | { op: "start_tasks"; ids: string[] }
  | { op: "task_action"; task_id: string; action: "pause" | "resume" | "cancel" | "retry" }
  | { op: "delete_tasks"; ids: string[] }
  | { op: "housekeeping"; action: "clear_submitted" | "clear_cancelled" | "reset_interrupted" | "clear_logs" }
  | { op: "open_external"; url: string };

declare global {
  interface Window {
    lab: {
      send: (msg: CollectorCommand) => void;
      listen: (fn: (data: CollectorState) => void) => () => void;
    };
  }
}
