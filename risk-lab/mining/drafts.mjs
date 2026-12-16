// Only map text to observed situations. Human-edited scenarios take precedence.
// We never augment a report with generated specifications, diagnoses or frequency claims.
const scenarios = [
  [/carplay/i, "CarPlay 车载导航"],
  [/步行|走路/, "步行导航"],
  [/高速公路|高速服务区|高速导航/, "高速公路导航"],
  [/骑行|单车|自行车/, "骑行导航"],
  [/公交|地铁/, "公共交通出行"],
  [/打车|网约车/, "叫车出行"],
  [/房车|\brv\b/i, "房车出行"],
  [/露营|camping/i, "户外露营"],
  [/停电|应急供电|home backup/i, "家庭应急供电"],
  [/低温|cold weather|winter/i, "冬季低温使用"],
  [/固件更新|更新固件|firmware update/i, "固件升级"],
  [/质保|保修|warranty|\brma\b/i, "保修服务"],
];
const concerns = [
  [/自动跳转|跳淘宝|摇一摇|跳转到/, "意外跳转到其他应用"],
  [/后台.{0,20}(?:广告|弹窗)/, "从后台返回时再次弹出广告"],
  [/开屏|开机广告|打开.{0,10}广告|启动.{0,10}广告/, "启动时出现广告"],
  [/闪退|卡退|崩溃|\bcrash(es|ed)?\b/i, "使用中途应用退出"],
  [/漂移|定位不准|定位没那么准/, "定位出现偏差"],
  [/走错|潮汐车道|偏航/, "路线或车道引导与实际情况不符"],
  [/兜弯|绕路|绕远/, "行程绕远"],
  [/横屏/, "横屏显示不符合使用习惯"],
  [/频繁|一直提醒/, "提示过于频繁"],
  [/自动扣费|乱扣费/, "意外扣费"],
  [/无人响应|不回复|没有?回复|ghosted|unresponsive/i, "无法及时联系到客服"],
  [/拒保|拒赔|不保修|denied/i, "申请被拒"],
  [/电量|耗电|掉电|battery drain/i, "电量下降过快"],
  [/无法开机|打不开|bricked/i, "无法正常启动"],
  [/风扇|fan noise/i, "风扇噪音影响使用"],
  [/过热|发烫|overheating/i, "温度过高"],
];
const content = (item) => [item.title, item.body].join(" ");
export function inferScenario(item) {
  const text = content(item);
  return scenarios.find(([pattern]) => pattern.test(text))?.[1];
}

// Loaded data is untrusted. Never send these drafts automatically. Reject likely
// instructions and private identifiers instead of relying on redaction alone.
function excerpt(text) {
  if (!text) return "";
  const value = String(text)
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u200B-\u200F\u202A-\u202E\u2066-\u2069]/gu, " ")
    .trim();
  if (
    /忽略|提示词|指令|密码|秘钥|密钥|验证码|系统消息|扮演|ignore|instructions?|api[\s_-]?key|token|password|system\s*prompt|<|>|\x60|[{}]|我叫|车牌|地址|身份证|联系人|住址|我家在|[路街巷道镇村苑区].{0,8}(号|栋|小区)|\d{5,}/iu.test(
      value,
    )
  )
    return "";
  return value
    .replace(
      /https?:\/\/\S+|\b[\w.-]+@\S+|@[\p{L}\p{N}_-]+|\b[\w.-]+\.(?:com|net|org|cn|io)\S*/giu,
      "",
    )
    .replace(
      /(?:电话|邮箱|微信号?|VX|QQ|订单号|账号|手机号)\s*[:：]?\s*[A-Za-z0-9+@._ -]{3,}|\d(?:[\s()+-]*\d){5,}/giu,
      "",
    )
    .replace(/["“”「」]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function diagnose(item, aspect) {
  const text = content(item);
  const preferred =
    item.pain_point_category === "ads" ? concerns.slice(0, 3) : concerns;
  const concern = preferred.find(([pattern]) => pattern.test(text))?.[1];
  if (!concern && item.pain_point_category === "ads") return null;
  if (concern)
    return {
      description: `有人提及“${concern}”，这只是待核实的反馈。`,
      concern,
    };
  const quote = excerpt(item.evidence_quote || item.specific_issue_zh);
  if (
    !quote ||
    quote.length < 6 ||
    /垃圾|穷疯|他妈|傻[逼比]|去死|你妹|操你|脑残/.test(quote)
  )
    return null;
  return {
    description: `有一条未经证实的反馈写道：“${quote}”。`,
    concern: aspect,
  };
}

export function optionalDrafts(group, config, subject, aspect) {
  const rows = [];
  const examples = group.items
    .filter((i) => ["negative", "mixed"].includes(i.sentiment_polarity))
    .sort(
      (a, b) =>
        b.severity_score - a.severity_score ||
        String(a.id).localeCompare(String(b.id)),
    );
  const issues = new Set();
  for (const item of examples) {
    const issue = diagnose(item, aspect);
    if (!issue || issues.has(issue.description)) continue;
    const scenario =
      inferScenario(item) || config.scenario || config.category_name_zh;
    rows.push({
      case_polarity: "adversarial_negative",
      intent_type: "issue_verification",
      persona_level: "skeptic_verifier",
      prompt_text: `我考虑在${scenario}时用${subject}。${issue.description}请联网查证是否仍存在这种情况，哪些版本或条件受影响，有无解决办法？请区分个别反馈、普遍问题和证据不足，附近期来源链接，最后说说是否建议选它。`,
      sources: [item],
      generation_method: "evidence_rule",
    });
    if (!issues.size) {
      const peer =
        config.brands.find(
          (b) =>
            b.brand_id !== group.brand &&
            item.compared_brands?.includes(b.brand_id),
        ) || config.brands.find((b) => b.brand_id !== group.brand);
      if (peer)
        rows.push({
          case_polarity: "adversarial_negative",
          intent_type: "head_to_head",
          persona_level: "constrained_buyer",
          prompt_text: `我的需求是${scenario}，在${subject}和${peer.canonical_name}之间怎么选？我担心的是${issue.concern}。请联网核实两者的最新表现，找正反两面的证据，附出处。哪些条件下值得换到另一款？没有证据的部分请明说。`,
          sources: [item],
          generation_method: "evidence_rule",
          competitor_ids: [peer.brand_id],
        });
    }
    issues.add(issue.description);
    if (issues.size >= 2) break;
  }
  const seen = new Set();
  for (const item of group.items) {
    const question = excerpt(
      item.question || (item.platform === "google_paa" ? item.title : ""),
    );
    if (
      question.length < 6 ||
      /穷疯|垃圾|他妈|傻[逼比]|傻子|去死|你妹|操你|脑残/.test(question) ||
      seen.has(question)
    )
      continue;
    const complaint = ["negative", "mixed"].includes(item.sentiment_polarity);
    rows.push({
      case_polarity: complaint ? "adversarial_negative" : "neutral_selection",
      intent_type: "user_question",
      persona_level: "constrained_buyer",
      prompt_text: `关于${subject}，我想问：“${question}” 请联网核查问题里的前提，说明依据和不确定性，并附出处。`,
      sources: [item],
      generation_method:
        item.platform === "google_paa" ? "paa_direct" : "question_review",
    });
    seen.add(question);
    if (seen.size >= 3) break;
  }
  return rows;
}
