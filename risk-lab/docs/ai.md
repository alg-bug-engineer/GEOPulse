# AI 决策拦截诊断系统：数据层架构与工程详细设计文档

> **文档版本**：v1.0  
> **适用阶段**：本地单机验证（Local-First MVP） → 腾讯云新加坡节点平滑迁移  
> **核心目标**：构建低成本、高保真、可扩展的海外公开语料采集与加工底座，将 Reddit、YouTube、Google PAA 等非结构化社区诉求转化为带溯源锚点的标准 GEO 诊断 Prompt 池，并与下游多平台 AI 采集工具彻底解耦。

---

## 1. 核心设计原则与架构边界

本数据系统服务于“中国出海品牌在海外 AI 搜索（ChatGPT / Perplexity / Gemini）中的决策拦截诊断”，在一人公司（OPC）与本地起步的约束下，确立以下五项工程原则：

1. **ELT 原始数据绝对保真（Raw Immutable）**：所有平台拉取的原始响应一字不落存入数据库的 `JSONB` 字段（并可按日归档为本地 JSONL 文件）。后续规则迭代、模型升级或新增分析维度，均直接重算本地库，**不重复消耗外部抓取配额**。
2. **采集源高度模块化（Plugin Adapter）**：每个外部平台只实现统一的适配器接口（`BaseSourceAdapter`），内部消化鉴权、分页、限流与字段映射。未来接入 G2、Trustpilot、Amazon Reviews 或国内黑猫投诉时，仅需新增单个模块，下游表结构零改动。
3. **规则与模型分层协同（Hybrid Pipeline）**：
   * **确定性规则层（0 成本）**：负责品牌/型号实体初筛、楼中楼上下文继承、外部链接抽取、去重与基础去噪。
   * **大模型语义层（低成本批处理）**：负责反讽识别、隐性指代消解、痛点抽象聚类、情绪极性打分以及多态提问 Prompt 合成。
4. **品牌词库配置化与独立维护**：品牌、别名、产品型号、竞品组和官方域名统一在外部 YAML 文件中管理，支持 Git 版本控制并热同步至数据库。
5. **上下游严格解耦**：数据层（上游）只负责产出标准化的 `Prompt 任务包`；AI 采集工具（下游）只负责消费任务包并回传各 AI 平台的真实回答与引用链接。两者通过标准 JSON 协议衔接。

---

## 2. 系统数据流全景图

```text
[独立配置文件]                         [外部数据源 (模块化 Adapter)]
 brands.yaml                           ├── Reddit Adapter (OAuth / JSON)
 taxonomy.yaml                         ├── YouTube Adapter (Data API v3)
      │                                ├── Google PAA Adapter (Serper/DataForSEO)
      ▼                                └── (预留) G2 / Trustpilot / Amazon ...
(同步入库)                                             │
      │                                                ▼ (统一 RawDocument 格式)
      │                                   ┌────────────────────────┐
      │                                   │ Layer 1: 原始语料底座   │
      │                                   │ raw_documents (JSONB)  │ ──▶ 本地 JSONL 备份 / 后续 COS 归档
      │                                   └───────────┬────────────┘
      │                                               │
      ├───────────────────────┐                       ▼
      │                       │           ┌────────────────────────┐
      ▼                       │           │ Layer 2: 规则初筛引擎   │
[brand_registry] ─────────────┼─────────▶ │ • 品牌/型号词库匹配     │
                              │           │ • 父子帖品牌上下文继承  │
                              │           │ • URL 提取 & 垃圾过滤   │
                              │           └───────────┬────────────┘
                              │                       │ (仅保留高价值候选语料 ~20%)
                              │                       ▼
                              │           ┌────────────────────────┐
                              │           │ Layer 3: LLM 语义加工   │
                              │           │ • 痛点抽取与反讽识别    │
                              │           │ • 正反例极性与严重度    │
                              │           │ • 写入 extracted_insights│
                              │           └───────────┬────────────┘
                              │                       │
                              │                       ▼
                              │           ┌────────────────────────┐
                              └─────────▶ │ Layer 4: Prompt 合成池  │
                                          │ • 痛点聚类 & 决策因子   │
                                          │ • 多态 Prompt 生成      │
                                          │ • 挂载原始证据 URL 锚点 │
                                          │ • 写入 prompt_pool      │
                                          └───────────┬────────────┘
                                                      │
                             ═════════════════════════╪═════════════════════════
                                   上下游解耦边界 (Standard Task JSON API/Queue)
                             ═════════════════════════╪═════════════════════════
                                                      ▼
                                          ┌────────────────────────┐
                                          │ 下游：多平台 AI 采集工具 │
                                          │ ChatGPT / Perplexity / │
                                          │ Gemini 实时提问与抓取   │
                                          └────────────────────────┘
```

---

## 3. 独立品牌与品类词库规范

为确保品牌资产独立可维护，采用 **Git 管理 YAML + 启动脚本幂等同步至数据库** 的方式。词库不仅包含品牌名，还必须包含**具体型号**（海外用户在 Reddit 吐槽时常只提型号如 `DELTA Pro` 而不提品牌 `EcoFlow`）以及**官方域名**（用于下游区分 AI 引用的是官方信源还是第三方差评）。

### 3.1 品牌词库示例（`config/brands_portable_power.yaml`）

```yaml
category_id: "portable_power_station"
category_name_en: "Portable Power Station"
category_name_zh: "便携式储能电源"
version: "2026.12.01"

# 行业通用高频排雷种子词（用于规则初筛与平台检索）
seed_pain_keywords:
  - "warranty"
  - "customer service"
  - "stopped working"
  - "dead"
  - "bricked"
  - "battery drain"
  - "cold weather"
  - "firmware update"
  - "fan noise"
  - "refund"
  - "overheating"
  - "vs"
  - "alternative"

brands:
  - brand_id: "ecoflow"
    canonical_name: "EcoFlow"
    aliases:
      - "eco flow"
      - "ecoflow tech"
      - "正浩"
    product_lines:
      - "DELTA Pro"
      - "DELTA 2"
      - "DELTA 2 Max"
      - "DELTA Pro Ultra"
      - "RIVER 2"
      - "RIVER 2 Pro"
      - "Wave 2"
    official_domains:
      - "ecoflow.com"
      - "us.ecoflow.com"
      - "eu.ecoflow.com"
    competitor_ids: ["bluetti", "jackery", "anker_solix"]

  - brand_id: "bluetti"
    canonical_name: "BLUETTI"
    aliases:
      - "bluetti power"
      - "铂陆帝"
    product_lines:
      - "AC200MAX"
      - "AC200L"
      - "AC180"
      - "EB3A"
      - "Apex 300"
    official_domains:
      - "bluettipower.com"
    competitor_ids: ["ecoflow", "jackery", "anker_solix"]

  - brand_id: "jackery"
    canonical_name: "Jackery"
    aliases:
      - "电小二"
    product_lines:
      - "Explorer 1000"
      - "Explorer 1000 Plus"
      - "Explorer 2000 Plus"
      - "Explorer 3000 Pro"
    official_domains:
      - "jackery.com"
    competitor_ids: ["ecoflow", "bluetti", "anker_solix"]
```

---

## 4. 模块化多平台原始采集规范

### 4.1 统一适配器抽象接口

所有数据源适配器必须继承同一个抽象基类，只输出标准的 `RawDocumentDTO` 对象，屏蔽底层 API 和数据结构差异：

```python
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime
from typing import Iterator, Optional, Dict, Any, List

@dataclass
class RawDocumentDTO:
    platform: str                    # 'reddit' | 'youtube' | 'google_paa'
    doc_type: str                    # 'post' | 'comment' | 'video' | 'paa_question'
    native_id: str                   # 平台唯一 ID（如 Reddit t3_xxx / t1_xxx）
    parent_native_id: Optional[str]  # 直接父节点 ID（用于评论还原上下文）
    thread_root_id: Optional[str]    # 根主题 ID（帖子 ID / 视频 ID / 根搜索词哈希）
    source_url: str                  # 精确可访问的原始链接（用于后续 AI 引用比对）
    title: Optional[str]             # 标题（主帖/视频标题/PAA 问题文本）
    body: str                        # 正文或评论内容
    author: Optional[str]            # 作者标识
    language: str                    # 'en' | 'zh' 等
    published_at: Optional[datetime] # 原文发布时间（判断过时负面的关键字段）
    metrics: Dict[str, Any]          # 互动指标：{"upvotes": 42, "replies": 12, "views": 5000}
    search_query_context: str        # 触发此次抓取的查询词/板块名
    raw_payload: Dict[str, Any]      # 平台返回的完整原始 JSON，禁止删减

class BaseSourceAdapter(ABC):
    platform_name: str

    @abstractmethod
    def fetch(self, query_config: Dict[str, Any], cursor: Optional[str] = None) -> Iterator[RawDocumentDTO]:
        """按配置拉取数据并逐条产出标准 RawDocumentDTO"""
        pass
```

### 4.2 三大首发平台采集策略（本地优先低成本选型）

| 平台 | 推荐接入方式 | 采集颗粒度与关键留存信息 | 本地与上云风控注意事项 |
| :--- | :--- | :--- | :--- |
| **Reddit** | 官方 Reddit API (`PRAW` / OAuth2) | 1. 目标 Subreddit（如 `r/SolarDIY`, `r/CampingGear`, `r/VanLife`, 品牌官方 Sub）的热帖与搜索结果。<br>2. **必须抓取前 2 层高赞评论树**，保留 `parent_native_id` 和 `thread_root_id`。 | 官方 OAuth 免费额度为 100 req/min，本地直接挂代理或直连即可稳定跑通，切忌无鉴权暴力爬网页。 |
| **YouTube** | 官方 YouTube Data API v3 | 1. 关键词搜索相关评测/避坑视频（如 `EcoFlow review`, `EcoFlow problem`）的元数据。<br>2. 抓取视频下高赞评论（`commentThreads`）。<br>3. （可选扩展）通过 `youtube-transcript-api` 拉取视频英文字幕。 | 每日免费 10,000 units 配额，足够单品类的冷启动与日常增量监控。视频链接需规范化为标准格式以便后续 URL 比对。 |
| **Google PAA** | 第三方 SERP API（首选 **Serper.dev** 或 **DataForSEO**） | 1. 围绕 `[品牌]`、`[品牌] vs [竞品]`、`[品类] problems`、`best [品类]` 发起检索。<br>2. 抽取 `peopleAlsoAsk` 节点中的问题、摘要片段（snippet）以及**官方给出的答案来源 URL**。 | 绝对不要自己写浏览器硬爬 Google SERP。Serper.dev 免费注册即送数千次额度，按量付费成本极低，直接返回干净 JSON。 |

### 4.3 幂等与增量同步机制
* **防重入主键**：数据库以 `(platform, native_id)` 作为联合唯一约束。
* **增量更新**：对同一条帖子/评论重复抓取时，若 `content_hash` 未变，仅更新 `metrics`（点赞数变化趋势）和 `last_fetched_at`；若正文被作者编辑（例如作者补充了“更新：售后最后给我换新了”），则更新正文并标记 `needs_reprocess = TRUE`。

---

## 5. 核心数据库建模（PostgreSQL DDL）

本地开发强烈建议使用 **Docker 启动单实例 PostgreSQL 16**，避免前期用 SQLite 后期迁移到腾讯云 PostgreSQL 时重写 `JSONB`、数组类型和全文检索索引。

```sql
-- 启用常用扩展
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. 品牌与品类词库表（由 YAML 同步，支持独立维护）
-- ============================================================================
CREATE TABLE brand_registry (
    brand_id          VARCHAR(64) PRIMARY KEY,
    category_id       VARCHAR(64) NOT NULL,
    canonical_name    VARCHAR(128) NOT NULL,
    aliases           TEXT[] NOT NULL DEFAULT '{}',
    product_lines     TEXT[] NOT NULL DEFAULT '{}',
    official_domains  TEXT[] NOT NULL DEFAULT '{}',
    competitor_ids    TEXT[] NOT NULL DEFAULT '{}',
    config_version    VARCHAR(32),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_brand_category ON brand_registry (category_id);

-- ============================================================================
-- 2. 原始语料底座表（只增不改核心 payload，绝对保真）
-- ============================================================================
CREATE TABLE raw_documents (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    platform              VARCHAR(32) NOT NULL,           -- reddit, youtube, google_paa
    doc_type              VARCHAR(32) NOT NULL,           -- post, comment, video, paa_question
    native_id             VARCHAR(128) NOT NULL,
    parent_native_id      VARCHAR(128),                   -- 还原楼中楼指代上下文
    thread_root_id        VARCHAR(128),                   -- 归属同一主题帖/视频
    source_url            TEXT NOT NULL,
    title                 TEXT,
    body                  TEXT NOT NULL DEFAULT '',
    author                VARCHAR(128),
    language              VARCHAR(16) DEFAULT 'en',
    published_at          TIMESTAMPTZ,
    metrics               JSONB NOT NULL DEFAULT '{}'::jsonb,
    search_query_context  TEXT,
    content_hash          VARCHAR(64) NOT NULL,           -- SHA256(title + body)
    raw_payload           JSONB NOT NULL,                 -- 完整原始 JSON 留底
    
    -- 规则预筛与处理状态字段
    rule_matched_brands   TEXT[] NOT NULL DEFAULT '{}',   -- 规则层直接或继承命中的品牌
    extracted_urls        TEXT[] NOT NULL DEFAULT '{}',   -- 正文中附带的外部链接
    process_status        VARCHAR(32) NOT NULL DEFAULT 'pending', -- pending | filtered_out | processed | failed
    first_fetched_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_fetched_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_platform_native_id UNIQUE (platform, native_id)
);

CREATE INDEX idx_raw_docs_status ON raw_documents (process_status, platform);
CREATE INDEX idx_raw_docs_thread ON raw_documents (platform, thread_root_id);
CREATE INDEX idx_raw_docs_brands ON raw_documents USING GIN (rule_matched_brands);
CREATE INDEX idx_raw_docs_published ON raw_documents (published_at DESC);

-- ============================================================================
-- 3. 加工特征与痛点洞察表（规则 + LLM 语义提取产出）
-- ============================================================================
CREATE TABLE extracted_insights (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    raw_doc_id            UUID NOT NULL REFERENCES raw_documents(id) ON DELETE CASCADE,
    category_id           VARCHAR(64) NOT NULL,
    
    -- 实体与对比关系
    target_brands         TEXT[] NOT NULL DEFAULT '{}',   -- 经模型确认实际讨论的品牌
    compared_brands       TEXT[] NOT NULL DEFAULT '{}',   -- 同时被拿来对比的竞品
    mentioned_models      TEXT[] NOT NULL DEFAULT '{}',   -- 提及的具体型号
    
    -- 语义与痛点结构化字段
    is_actionable         BOOLEAN NOT NULL DEFAULT TRUE,  -- 是否具备商业诊断价值
    sentiment_polarity    VARCHAR(16) NOT NULL,           -- negative | positive | mixed | neutral
    is_sarcasm            BOOLEAN NOT NULL DEFAULT FALSE, -- 是否反讽吐槽
    pain_point_category   VARCHAR(64),                    -- 归一化一级维度：battery, warranty, firmware, noise, price...
    specific_issue        TEXT,                           -- 具体痛点摘要（英文）
    specific_issue_zh     TEXT,                           -- 具体痛点摘要（中文，供出海客户看板展示）
    user_scenario         VARCHAR(128),                   -- 使用场景：rv_camping, home_backup, winter_use...
    severity_score        SMALLINT CHECK (severity_score BETWEEN 1 AND 5), -- 1=轻微吐槽, 5=致命劝退
    evidence_quote        TEXT,                           -- 原始语料中最具代表性的一句引文
    referenced_urls       TEXT[] NOT NULL DEFAULT '{}',   -- 原文提及或本条记录指向的高危信源 URL
    
    -- 可追溯性元数据（方便后期更换模型或升级 Prompt 重算）
    pipeline_version      VARCHAR(32) NOT NULL,           -- 如 'rule_v1+llm_v1'
    model_used            VARCHAR(64),                    -- 如 'gemini-2.5-flash-lite' / 'deepseek-chat'
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_insights_brands ON extracted_insights USING GIN (target_brands);
CREATE INDEX idx_insights_pain ON extracted_insights (category_id, pain_point_category, sentiment_polarity);
CREATE INDEX idx_insights_raw_doc ON extracted_insights (raw_doc_id);

-- ============================================================================
-- 4. 标准诊断 Prompt 任务池（面向下游 AI 采集器的核心输入表）
-- ============================================================================
CREATE TABLE prompt_pool (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    prompt_code           VARCHAR(64) UNIQUE NOT NULL,    -- 人类可读编号，如 pmt_ecoflow_neg_001
    category_id           VARCHAR(64) NOT NULL,
    target_brand_id       VARCHAR(64),                    -- 针对单品牌的排雷词填此项；泛品类词可为空
    competitor_ids        TEXT[] NOT NULL DEFAULT '{}',
    
    -- 核心提问与测试分类
    prompt_text           TEXT NOT NULL,                  -- 最终发送给 AI 平台的真实英文提问
    prompt_text_zh        TEXT,                           -- 中文翻译（供国内客户阅读）
    intent_type           VARCHAR(32) NOT NULL,           -- negative_verification | head_to_head | category_selection | baseline_review
    case_polarity         VARCHAR(16) NOT NULL,           -- adversarial_negative(反例/排雷) | neutral_selection(中性选品) | positive_baseline(正例基准)
    persona_level         VARCHAR(32) NOT NULL,           -- novice_broad(小白泛问) | constrained_buyer(带条件买家) | skeptic_verifier(排雷质疑者)
    pain_point_category   VARCHAR(64),
    risk_weight           NUMERIC(4,2) DEFAULT 1.00,      -- 权重（综合社区讨论频次 + 严重度 + PAA 命中）
    
    -- 溯源锚点（核心资产：记录该 Prompt 由哪些真实社区证据生成）
    origin_insight_ids    UUID[] NOT NULL DEFAULT '{}',
    origin_evidence_urls  TEXT[] NOT NULL DEFAULT '{}',   -- 供下游比对：AI 是否真的引用了这些社区差评 URL
    generation_method     VARCHAR(32) NOT NULL,           -- template_rule | llm_synthesized | paa_direct
    
    is_active             BOOLEAN NOT NULL DEFAULT TRUE,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_prompt_active ON prompt_pool (category_id, target_brand_id, is_active);
CREATE INDEX idx_prompt_intent ON prompt_pool (intent_type, case_polarity);

-- ============================================================================
-- 5. 采集游标与运行日志表（支撑持续增量调度）
-- ============================================================================
CREATE TABLE ingestion_checkpoints (
    checkpoint_key        VARCHAR(128) PRIMARY KEY,       -- 如 'reddit:r/SolarDIY:ecoflow'
    platform              VARCHAR(32) NOT NULL,
    last_cursor           TEXT,
    last_published_at     TIMESTAMPTZ,
    total_fetched_count   INTEGER NOT NULL DEFAULT 0,
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 6. 混合加工管线：规则与模型的协同细节

为了把 API 费用压到极低，同时保证对 Reddit/YouTube 口语和反讽的高准确率，加工管线分为三个递进阶段。

### 阶段 A：确定性规则初筛（Python 本地运行，0 Token 成本）

1. **词边界精准匹配**：基于 `brand_registry` 构建正则表达式（或 Aho-Corasick 自动机），匹配 `canonical_name`、`aliases` 和 `product_lines`。命中型号（如 `DELTA 2`）自动反查归属到标准品牌（`ecoflow`）。
2. **楼中楼上下文继承（关键去盲区规则）**：
   * 社区评论中大量存在无主语吐槽（主帖标题是 *"My EcoFlow DELTA Pro died after firmware update"*，底下高赞评论写着 *"Same here, support ghosted me for 3 weeks"*）。
   * 规则引擎按 `thread_root_id` 关联父帖：如果子评论未显式命中品牌词，但父帖命中了单一品牌，则子评论自动继承父帖的 `rule_matched_brands`，并标记为上下文关联候选。
3. **链接抽取与噪声过滤**：
   * 正则提取正文中的所有 URL 写入 `extracted_urls`。
   * 过滤掉字数过短（如少于 20 字符的 `"Thanks!"`、`"LOL"`）、已删除内容（`[deleted]`）及低互动垃圾水贴，将约 70%–80% 无价值记录直接标为 `filtered_out`。

### 阶段 B：LLM 语义解析与痛点提取（结构化批处理）

仅对通过阶段 A 的有效语料调用低成本、高吞吐模型（如 `gemini-2.5-flash-lite`、`gpt-4o-mini` 或 `deepseek-chat`），并开启 **Structured Outputs（严格 JSON Schema 校验）**。

* **上下文拼接技巧**：送入模型时，若当前记录是 `comment`，必须把 `[Parent Title]` 一并拼接进输入，彻底解决代词指代问题。
* **模型输出 Schema 示例**：

```json
{
  "is_actionable": true,
  "target_brands": ["ecoflow"],
  "compared_brands": ["bluetti"],
  "mentioned_models": ["DELTA 2"],
  "sentiment_polarity": "negative",
  "is_sarcasm": false,
  "pain_point_category": "customer_service_warranty",
  "specific_issue": "Warranty replacement takes over 4 weeks with unresponsive email support",
  "specific_issue_zh": "质保换新耗时超过4周且邮件客服失联",
  "user_scenario": "home_backup",
  "severity_score": 5,
  "evidence_quote": "Waited 32 days for an RMA label and they kept closing my support ticket."
}
```

### 阶段 C：正反例界定与多态 Prompt 合成

在 GEO 诊断中，“正反例”必须区分两个维度，避免数据混淆：
* **语料层正反例（`extracted_insights.sentiment_polarity`）**：记录真实用户是在夸（正例，可用于提炼品牌差异化优势）还是在骂（反例，用于定位转化劝退雷区）。
* **评测层正反例（`prompt_pool.case_polarity`）**：记录这条 Prompt 在测试 AI 时的攻击性定位：
  1. **`adversarial_negative`（排雷/反例探针）**：直接针对高频痛点发难，测试 AI 是否会给出劝退结论（例如：*"Is EcoFlow warranty and customer support reliable, or do they reject claims?"*）。
  2. **`neutral_selection`（隐性淘汰/中性选品）**：带真实约束条件但不点名品牌，测试品牌是否会被 AI 隐性漏推（例如：*"Best 2000Wh portable power station for winter RV camping under $1500 with reliable support"*）。
  3. **`positive_baseline`（正例基准对照组）**：常规评测问法，用于衡量品牌在无负面引导下的基础可见度与正面卖点覆盖率（例如：*"What are the main advantages of EcoFlow DELTA 2 Max for home backup?"*）。

**合成策略（规则模板 + LLM 扩写双轨并行）**：
* **Google PAA 直接转化（规则为主）**：PAA 本身就是真实搜索疑问句，清洗去重后直接进入 `prompt_pool`（`generation_method = 'paa_direct'`）。
* **痛点聚类后多态合成（模型为主）**：每周按 `(target_brand, pain_point_category)` 对 `extracted_insights` 聚合，取 Top 高频痛点及对应原帖 URL，让 LLM 为每个核心痛点一次性生成上述 3 种不同颗粒度（小白泛问、带条件买家、排雷质疑者）的标准英文 Prompt，并自动将原始高危帖子 URL 写入 `origin_evidence_urls`。

---

## 7. 上下游解耦接口协议（对接 AI 采集工具）

数据层不关心下游使用 Playwright、API 还是第三方采集服务去抓取 ChatGPT/Perplexity。上游只负责导出（或通过本地 API / 消息队列下发）标准任务包，下游执行后按标准结构回传。

### 7.1 上游 → 下游：标准任务下发协议（Task Payload）

```json
{
  "batch_id": "batch_20261215_ecoflow",
  "target_ai_platforms": ["chatgpt_search", "perplexity", "gemini"],
  "run_config": {
    "runs_per_prompt": 3,
    "geo_region": "US",
    "language": "en"
  },
  "tasks": [
    {
      "prompt_id": "7f3c9a12-...",
      "prompt_code": "pmt_ecoflow_neg_014",
      "prompt_text": "Does EcoFlow DELTA Pro have serious battery drain or BMS calibration issues in cold weather?",
      "intent_type": "negative_verification",
      "case_polarity": "adversarial_negative",
      "target_brand": "EcoFlow",
      "competitors": ["BLUETTI", "Jackery", "Anker SOLIX"],
      "official_domains": ["ecoflow.com", "us.ecoflow.com"],
      "origin_evidence_urls": [
        "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_cold_weather_drop/",
        "https://www.youtube.com/watch?v=xyz123"
      ]
    }
  ]
}
```

### 7.2 下游 → 上游（或归因模块）：结果回传核心字段约定

下游采集器返回每个平台的原始回答后，利用上游透传的 `official_domains` 和 `origin_evidence_urls`，即可直接完成自动化的**“证据闭环校验”**：

```json
{
  "batch_id": "batch_20261215_ecoflow",
  "prompt_id": "7f3c9a12-...",
  "ai_platform": "perplexity",
  "run_index": 1,
  "collected_at": "2026-12-15T16:30:00Z",
  "raw_answer_markdown": "...",
  "cited_sources": [
    {
      "rank": 1,
      "url": "https://www.reddit.com/r/SolarDIY/comments/1a2b3c/ecoflow_cold_weather_drop/",
      "domain": "reddit.com",
      "is_official_domain": false,
      "matches_origin_evidence": true
    }
  ]
}
```

> **设计亮点**：当 `matches_origin_evidence` 为 `true` 时，系统能直接向品牌方出具铁证——“我们在 Reddit 发现的这条 18 个月前的旧帖，正在被 Perplexity 作为第 1 信源直接引用来回答买家提问”。

---

## 8. 本地优先工程结构与腾讯云新加坡迁移路径

### 8.1 本地开发目录骨架

```text
geo-data-engine/
├── docker-compose.yml            # 一键启动本地 PostgreSQL 16 (+ 可选 Adminer/pgAdmin)
├── .env                          # 存放 API Keys (REDDIT, YOUTUBE, SERPER, LLM, DB_URL)
├── config/
│   ├── brands_portable_power.yaml
│   └── sources_schedule.yaml     # 配置每个品类要扫的 Subreddit、YouTube 词、PAA 词
├── data_archive/                 # 本地冷备份目录（按平台/日期落盘原始 .jsonl.gz）
├── migrations/
│   └── 001_init_schema.sql       # 上述 PostgreSQL DDL
├── src/
│   ├── db/                       # SQLAlchemy / psycopg3 数据库连接与 CRUD
│   ├── adapters/                 # 模块化数据源适配器
│   │   ├── base.py               # BaseSourceAdapter & RawDocumentDTO
│   │   ├── reddit_adapter.py
│   │   ├── youtube_adapter.py
│   │   └── google_paa_adapter.py
│   ├── pipeline/
│   │   ├── brand_sync.py         # YAML -> brand_registry 同步
│   │   ├── rule_filter.py        # 规则匹配 + 父子帖品牌继承 + URL 抽取
│   │   ├── llm_extractor.py      # 批处理语义提取 -> extracted_insights
│   │   └── prompt_synthesizer.py # 痛点聚类 & 正反例多态 Prompt 合成 -> prompt_pool
│   └── export/
│       └── task_exporter.py      # 导出标准 JSON 任务包供下游 AI 采集器消费
└── cli.py                        # 本地命令行入口：ingest / filter / extract / build-prompts / export
```

### 8.2 本地冷启动成本估算（单垂直品类，3–5 个品牌）
* **基础设施**：本地 Docker PostgreSQL（$0）。
* **语料采集**：Reddit API 免费 + YouTube Data API 免费配额 + Serper.dev（前 2,500 次免费，后续约 $1 / 1,000 次）。
* **LLM 批处理加工**：抓取 5,000 条原始语料 → 规则初筛剩 1,000 条 → 调用轻量模型抽取痛点与合成 200 条 Prompt，总 Token 费用约 **$0.5 – $2**。

### 8.3 平滑迁移至腾讯云新加坡节点的 4 步清单

当本地验证完 1–2 个垂直品类的完整链路、准备扩展到多品类持续增量采集时，按以下低摩擦路径上云：

1. **数据库无痛迁移**：在腾讯云新加坡开通轻量应用服务器（或 CVM + 托管 PostgreSQL），本地执行 `pg_dump` 导出全量数据与表结构，在新加坡节点 `pg_restore` 还原，修改 `.env` 中的 `DATABASE_URL` 即可，业务代码零改动。
2. **冷数据归档上 COS**：将 `data_archive/` 的原始 `.jsonl.gz` 备份逻辑替换为写入腾讯云新加坡 COS（对象存储），降低云盘存储费用。
3. **调度自动化**：将本地手动执行的 `cli.py` 命令挂入新加坡节点的定时任务（初期用 `crontab` / `systemd timer`，任务增多后升级为轻量级 `Prefect` 或 `APScheduler`），按“每周全量刷新 PAA + 每日增量同步 Reddit/YouTube”的节奏自动运转。
4. **出口网络隔离**：新加坡云主机负责调度、入库与 LLM 调用；Reddit/YouTube 官方 API 和 Serper API 均可直接从新加坡节点稳定请求。仅在未来接入非官方爬虫源（如 Amazon/Trustpilot 网页）时，才在对应 Adapter 内部按需挂载海外住宅代理。