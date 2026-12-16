# 双语语料清洗与买前提问挖掘 (`mining/`)

负责将公开数据源（App Store / Reddit / YouTube / Google PAA / GitHub / Apify）与手动导入语料清洗入库并合成多态评测 Prompt：

- **预置双语赛道**（`config.mjs`）：`portable_power_station` (`en-US`)、`robot_vacuum` (`en-US`)、`navigation` (`zh-CN`)。
- **规则初筛管线**（`index.mjs`）：全半角归一化、URL 提取、SKU 型号反查品牌、同平台单品牌父帖上下文继承、噪声过滤（`deleted` / `blacklist` / `too_short` / `unmapped_app` / `no_brand_match` / `no_signal`）。
- **买前提问挖掘与多态合成**（`drafts.mjs` + `index.mjs`）：从社区疑问句与 Google PAA 抽取带热度分的 `mined_queries`，并按 `(brand, pain)` 聚类生成双语三臂评测问法与溯源证据锚点。
- **验证**：`node --test risk-lab/mining/mining.test.mjs`
