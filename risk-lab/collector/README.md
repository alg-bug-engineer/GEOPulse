# 多平台网页采集与归一化模块 (6 大 AI 平台)

`risk-lab/collector/` 与 `risk-lab/mac/` 共同构成完全独立于上游数据平台的下游采集端，通过标准协议 `geo.interception.v1` 衔接，严禁访问或引入 `server/` 与 `risk-data.sqlite`。

## 支持平台与会话模式

- 支持 **豆包 (`doubao`)、DeepSeek (`deepseek`)、Kimi (`kimi`)、腾讯元宝 (`yuanbao`)、ChatGPT (`chatgpt`)、Perplexity (`perplexity`)**。
- `isolated` 模式保存在独立应用数据目录 `BrandCiteLab Risk Lab`；`desktop` 模式只读复用同机桌面版账号分区（使用前请关闭原桌面应用）。
- 严格遵守平台合规：遇到登录失效（`LOGIN_REQUIRED`）或人机安全验证（`CAPTCHA_REQUIRED`）时立即暂停该平台队列，提示用户在可见登录窗口自行处理，绝不尝试自动绕过或求解验证码。

## 归档与验证

- 所有采集流经 `clean.cjs` 剥离认证令牌、Cookie、设备号等敏感字段后再经 `normalize.mjs` 分离提取 `queries`、`results`（检索网页）与 `citations`（正文实际引用）。
- 离线单测：`node --test risk-lab/collector/collector.test.mjs risk-lab/mac/mac.test.mjs`
- 独立桌面端烟雾验证：`npm run test:mac --prefix risk-lab`
