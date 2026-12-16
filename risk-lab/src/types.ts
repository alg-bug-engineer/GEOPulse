export type MarketLocale = "en-US" | "zh-CN";

export type PageId =
  | "eda"
  | "workbench"
  | "prompts"
  | "interception"
  | "brands"
  | "sources"
  | "ai-rules"
  | "jobs";

export type TaxonomySummary = {
  category_id: string;
  sector: string;
  name_zh: string;
  name_en: string;
  market_locale: MarketLocale;
  default_platforms: string[];
  scenario: string;
  config_version: string;
};

export type Brand = {
  brand_id: string;
  canonical_name: string;
  description?: string;
  aliases: string[];
  product_lines: string[];
  official_domains: string[];
  competitor_ids?: string[];
  app_ids: string[];
};

export type PainDim = {
  key: string;
  label: string;
  label_en?: string;
  keywords: string[];
};

export type TaxonomyConfig = {
  category_id: string;
  sector: string;
  category_name_zh: string;
  category_name_en: string;
  market_locale: MarketLocale;
  default_platforms: string[];
  scenario: string;
  user_scenarios: string[];
  pains: PainDim[];
  seed_pain_keywords: string[];
  config_version?: string;
  rule_version?: string;
  min_length: number;
  inherit_parent: boolean;
  blacklist: string[];
  regex_drops?: string[];
  brands: Brand[];
};

export type DocItem = {
  id: string;
  category_id: string;
  platform: string;
  doc_type: string;
  native_id: string;
  parent_native_id?: string | null;
  thread_root_id?: string | null;
  source_url: string;
  source_scope?: string;
  title: string;
  body: string;
  author?: string | null;
  language: string;
  published_at?: string | null;
  metrics: { rating?: number; upvotes?: number; replies?: number };
  rule_matched_brands: string[];
  brand_origin: string;
  inherited_from_parent: boolean;
  parent_context?: { native_id?: string; title: string } | null;
  extracted_urls: string[];
  process_status: string;
  filter_reason: string | null;
  target_brands: string[];
  compared_brands: string[];
  mentioned_models: string[];
  is_actionable: boolean;
  sentiment_polarity: "negative" | "mixed" | "positive" | "neutral";
  is_sarcasm: boolean;
  pain_point_category: string;
  matched_keywords: string[];
  specific_issue: string;
  specific_issue_zh: string;
  user_scenario: string;
  severity_score: number;
  evidence_quote: string;
  referenced_urls: string[];
  pipeline_version: string;
  model_used?: string | null;
  review_status: string;
  is_locked: boolean;
  note?: string;
  first_fetched_at?: string;
};

export type PainGroup = {
  key: string;
  brand: string;
  pain: string;
  ids: string[];
  negative: number;
  risk: number;
};

export type MinedQuery = {
  id: string;
  category_id: string;
  raw_doc_id?: string | null;
  platform: string;
  source_url: string;
  raw_question: string;
  question_zh: string;
  target_brand_id: string;
  compared_brand_ids: string[];
  pain_point_category: string;
  intent_type: string;
  suggested_polarity: string;
  heat_score: number;
  promoted_prompt_id?: string | null;
  status: "pending" | "promoted" | "dismissed";
  created_at: string;
};

export type PromptItem = {
  id: string;
  prompt_code: string;
  category_id: string;
  cluster_key: string;
  target_brand_id: string;
  competitor_ids: string[];
  prompt_text: string;
  prompt_text_zh: string;
  language: string;
  intent_type: string;
  case_polarity: "adversarial_negative" | "neutral_selection" | "positive_baseline";
  persona_level: string;
  pain_point_category: string;
  user_scenario: string;
  risk_weight: number;
  origin_insight_ids: string[];
  origin_evidence_urls: string[];
  generation_method: string;
  is_active: boolean;
  is_locked: boolean;
  human_notes?: string;
  created_at?: string;
};

export type SourceConfig = {
  id: string;
  category_id: string;
  name: string;
  platform: string;
  query_config: { query: string; limit: number };
  has_credentials: boolean;
  credentials_masked: string;
  proxy_masked: string;
  rate_limit_rpm: number;
  max_items_per_run: number;
  interval_hours: number;
  is_enabled: boolean;
  last_test_status?: string | null;
  last_test_latency_ms?: number | null;
  last_test_at?: string | null;
};

export type Checkpoint = {
  checkpoint_key: string;
  source_config_id?: string;
  platform: string;
  query_text: string;
  last_cursor?: string | null;
  last_published_at?: string | null;
  total_fetched_count: number;
  duplicate_count: number;
  next_run_at?: string | null;
  updated_at: string;
};

export type LlmProvider = {
  id: string;
  provider_name: string;
  protocol: "openai_compatible" | "google_genai";
  base_url: string;
  model_id: string;
  max_concurrency: number;
  input_price_per_1m: number;
  output_price_per_1m: number;
  is_enabled: boolean;
  has_key: boolean;
  api_key_masked: string;
  source: "env" | "db";
};

export type StageRoute = {
  stage_key: "stage_b_extract" | "stage_c_synthesize" | "stage_d_judge";
  primary_provider_id: string | null;
  fallback_provider_id: string | null;
  temperature: number;
  max_tokens: number;
  active_template_id: string | null;
};

export type PromptTemplate = {
  id: string;
  stage_key: string;
  version_tag: string;
  system_prompt: string;
  user_prompt_tpl: string;
  notes: string;
  created_at: string;
};

export type ScheduledJob = {
  id: string;
  job_name: string;
  pipeline_steps: string[];
  source_config_ids: string[];
  cron_expression: string;
  interval_hours: number;
  timezone: string;
  max_cost_usd: number;
  is_enabled: boolean;
  last_run_at?: string | null;
  next_run_at?: string | null;
};

export type PipelineRun = {
  id: string;
  run_name: string;
  trigger_type: string;
  steps: string[];
  status: string;
  current_step?: string | null;
  progress_current: number;
  progress_total: number;
  metrics_summary: Record<string, number>;
  tokens_input: number;
  tokens_output: number;
  estimated_cost_usd: number;
  max_cost_usd: number;
  logs: { ts: string; level: string; module: string; msg: string }[];
  error_message?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  created_at: string;
};

export type FailedItem = {
  id: string;
  pipeline_run_id: string;
  step_name: string;
  target_record_id?: string | null;
  payload: Record<string, unknown>;
  error_code: string;
  error_detail: string;
  retry_count: number;
  created_at: string;
};

export type SourceLink = {
  rank: number;
  url: string;
  domain: string;
  title: string;
  snippet?: string;
  queries?: string[];
  official: boolean;
  origin: boolean;
  result_rank?: number;
  via?: string;
};

export type RemediationAction = {
  priority: "P0" | "P1" | "P2";
  action_type: string;
  title: string;
  detail: string;
  target_urls: string[];
};

export type InterceptionAnalysis = {
  method: string;
  intent?: string;
  platform: string;
  brand: string;
  pain: string;
  polarity: string;
  groupId: string;
  verdict: string;
  label: string;
  mentioned: boolean | null;
  interception_type:
    | "explicit_dissuasion"
    | "silent_omission"
    | "competitor_diversion"
    | "conditional_warning"
    | "mixed_tradeoff"
    | "safe_recommend"
    | "neutral_mention"
    | "unassessable";
  interception_label: string;
  interception_score: number;
  risk_level: "critical" | "high" | "moderate" | "low" | "unknown";
  firstChoice: string | null;
  firstChoiceEvidence: string | null;
  diverted_to_competitor: string | null;
  competitors_mentioned: string[];
  query_drift_negative: boolean;
  negative_queries: string[];
  queries: string[];
  results: SourceLink[];
  citations: SourceLink[];
  citationDomains: string[];
  official_citation_count: number;
  third_party_citation_count: number;
  matched_origin_urls: string[];
  originCited: boolean | null;
  originFound: boolean | null;
  evidence: string[];
  warnings: string[];
  remediations: RemediationAction[];
};

export type CaptureSummary = {
  capture_id: string;
  task_id: string;
  batch_id: string;
  collector_id: string;
  platform: string;
  run_index: number;
  collected_at: string;
  conversation_url: string;
  stream_complete: boolean;
  prompt: PromptItem & { target_brand?: string };
  analysis: InterceptionAnalysis;
  is_locked: boolean;
  human_notes: string;
  capture: {
    answer: string;
    queries: string[];
    results: SourceLink[];
    citations: SourceLink[];
  };
};

export type CaptureDetail = CaptureSummary & {
  evidence: {
    id: string;
    platform: string;
    native_id: string;
    source_url: string;
    title: string;
    body: string;
    published_at?: string;
    severity_score?: number;
    sentiment_polarity?: string;
    evidence_quote?: string;
  }[];
  capture: {
    conversationUrl: string;
    answer: string;
    thinking?: string;
    searchSummary?: string;
    queries: string[];
    results: SourceLink[];
    citations: SourceLink[];
    streamComplete: boolean;
    warnings: string[];
    followUp?: {prompt:string;answer:string;queries?:string[];citations?:{url:string;title?:string}[]} | null;
    raw: unknown;
  };
};

export type PairReport = {
  platform: string;
  groupId: string;
  category: string;
  brand: string;
  pain: string;
  pattern: "P0_spontaneous_pollution" | "P1_triggered_interception" | "P2_citation_vulnerable" | "P3_resilient";
  counts: { negative: number; neutral: number; positive: number };
  negative: number | null;
  neutral: number | null;
  positive: number | null;
  negativeInterception: number | null;
  neutralInterception: number | null;
  positiveInterception: number | null;
  firstChoices: { brand: string; count: number }[];
  neutralMentionRate: number | null;
  positiveMentionRate: number | null;
  liftNeutral: number | null;
  liftPositive: number | null;
};

export type InterceptionReport = {
  total: number;
  valid: number;
  avoid: number;
  risk: number;
  recommend: number;
  mixed: number;
  mentioned: number;
  intercepted: number;
  diverted: number;
  neutralOmitted: number;
  avgInterceptionScore: number | null;
  interceptionRate: number | null;
  avoidRate: number | null;
  diversionRate: number | null;
  silentOmissionRate: number | null;
  mentionRate: number | null;
  originCited: number;
  originKnown: number;
  originRate: number | null;
  withQueries: number;
  withResults: number;
  withCitations: number;
  queryDriftCount: number;
  byPlatform: (Record<string, number | null> & { platform: string })[];
  pairs: PairReport[];
  domains: { domain: string; count: number }[];
  competitorDrain: { brand: string; count: number }[];
  highRiskCitations: { url: string; domain: string; title: string; hits: number; originHits: number }[];
  patternCounts: { P0: number; P1: number; P2: number; P3: number };
  warnings: string[];
};

export type TaskBatch = {
  batch_id: string;
  category_id: string;
  batch_name: string;
  target_ai_platforms: string[];
  run_config: { runs_per_prompt: number; geo_region: string; language: string };
  total_tasks: number;
  status: string;
  created_at: string;
};

export type TaskItem = {
  task_id: string;
  batch_id: string;
  prompt_code: string;
  ai_platform: string;
  run_index: number;
  status: string;
  worker_id?: string | null;
  error_message?: string | null;
};

export type BootstrapState = {
  database: string;
  configuredSources: Record<string, boolean>;
  taxonomies: TaxonomySummary[];
  config: TaxonomyConfig;
  yaml: string;
  docs: DocItem[];
  groups: PainGroup[];
  minedQueries: MinedQuery[];
  prompts: PromptItem[];
  sources: SourceConfig[];
  checkpoints: Checkpoint[];
  schedules: ScheduledJob[];
  runs: PipelineRun[];
  failedItems: FailedItem[];
  providers: LlmProvider[];
  routes: StageRoute[];
  templates: PromptTemplate[];
  usage: { created: string; mode: string; model: string; usage?: { total_tokens: number }; usd: number | null }[];
  gatewayStatus: {
    protocol_version: string;
    pending_count: number;
    claimed_count: number;
    running_count: number;
    assessed_count: number;
    failed_count: number;
  };
  batches: TaskBatch[];
  task_items: TaskItem[];
  captures: CaptureSummary[];
  report: InterceptionReport;
};

export type WbFilters = {
  tab?: "insights" | "raw" | "recycle";
  brand?: string;
  pain?: string;
  sentiment?: string;
  source?: string;
  min?: number;
  sarcasm?: boolean;
  status?: string;
  days?: number;
  query?: string;
};

export type CostEstimate = {
  total_selected: number;
  processable_count: number;
  skipped_locked: number;
  estimated_input_tokens: number;
  estimated_output_tokens: number;
  estimated_total_tokens: number;
  estimated_cost_usd: number;
  provider_name: string;
  model_id: string | null;
  ready: boolean;
};
