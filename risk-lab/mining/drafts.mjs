// Bilingual scenario inference, privacy-safe user question mining, and optional extra prompt drafts.
const SCENARIO_RULES = [
  [/carplay/i, "CarPlay 车载导航", "CarPlay navigation"],
  [/步行|走路/, "步行导航", "walking navigation"],
  [/高速公路|高速服务区|高速导航/, "高速公路导航", "highway driving"],
  [/骑行|单车|自行车/, "骑行导航", "cycling navigation"],
  [/公交|地铁/, "公共交通出行", "public transit"],
  [/打车|网约车/, "叫车出行", "ride-hailing"],
  [/房车|\brv\b|camper|vanlife/i, "房车露营", "RV camping"],
  [/露营|camping|overland/i, "户外露营", "outdoor camping"],
  [/停电|应急供电|home backup|blackout|outage/i, "家庭应急备电", "home backup power"],
  [/低温|cold weather|winter|freezing|sub-?zero/i, "冬季低温使用", "cold weather winter use"],
  [/离网|太阳能|off-?grid|solar/i, "离网太阳能供电", "off-grid solar setup"],
  [/固件更新|更新固件|firmware update/i, "固件升级", "firmware update"],
  [/质保|保修|warranty|\brma\b/i, "保修服务", "warranty claim"],
  [/pet hair|shedding|dog|cat|宠物|猫毛|狗毛/i, "宠物家庭清洁", "pet hair cleaning"],
  [/carpet|rug|地毯/i, "厚地毯清洁", "thick carpet cleaning"],
];

const CONCERN_RULES = [
  [/自动跳转|跳淘宝|摇一摇|跳转到/, "意外跳转到其他应用", "unexpected app redirects"],
  [/后台.{0,20}(?:广告|弹窗)/, "从后台返回时再次弹出广告", "background return ads"],
  [/开屏|开机广告|打开.{0,10}广告|启动.{0,10}广告/, "启动时出现广告", "splash screen ads"],
  [/闪退|卡退|崩溃|\bcrash(es|ed)?\b/i, "使用中途应用退出", "app crashes mid-use"],
  [/漂移|定位不准|定位没那么准/, "定位出现偏差", "GPS location drift"],
  [/走错|潮汐车道|偏航/, "路线或车道引导与实际情况不符", "incorrect lane or route guidance"],
  [/兜弯|绕路|绕远/, "行程绕远", "detour routing"],
  [/无人响应|不回复|没有?回复|ghosted|unresponsive|closed.*ticket/i, "无法及时联系到客服", "unresponsive customer support"],
  [/拒保|拒赔|不保修|denied|reject/i, "质保申请被拒", "warranty claim rejection"],
  [/电量|耗电|掉电|battery drain|soc drop/i, "电量异常下降", "abnormal battery drain"],
  [/无法开机|打不开|bricked|dead on arrival/i, "设备无法正常启动", "device bricked or dead"],
  [/风扇|fan noise|loud fan/i, "风扇噪音影响使用", "excessive fan noise"],
  [/过热|发烫|overheating/i, "设备温度过高", "overheating during load"],
  [/leak|漏水/i, "基站漏水", "base station water leak"],
];

const content = (item) => [item.title, item.body].filter(Boolean).join(" ");

export function inferScenario(item, locale = "zh-CN") {
  const text = content(item);
  const hit = SCENARIO_RULES.find(([pattern]) => pattern.test(text));
  if (!hit) return undefined;
  return locale === "en-US" ? hit[2] : hit[1];
}

// Loaded data is untrusted. Never send raw prompt injection or private identifiers.
export function excerpt(text) {
  if (!text) return "";
  const value = String(text)
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u200B-\u200F\u202A-\u202E\u2066-\u2069]/gu, " ")
    .trim();
  if (
    /忽略|提示词|指令|密码|秘钥|密钥|验证码|系统消息|扮演|ignore|instructions?|api[\s_-]?key|token|password|system\s*prompt|<|>|`|[{}]|我叫|车牌|地址|身份证|联系人|住址|我家在|[路街巷道镇村苑区].{0,8}(号|栋|小区)|\d{5,}/iu.test(
      value,
    )
  ) {
    return "";
  }
  return value
    .replace(/https?:\/\/\S+|\b[\w.-]+@\S+|@[\p{L}\p{N}_-]+|\b[\w.-]+\.(?:com|net|org|cn|io)\S*/giu, "")
    .replace(/(?:电话|邮箱|微信号?|VX|QQ|订单号|账号|手机号)\s*[:：]?\s*[A-Za-z0-9+@._ -]{3,}|\d(?:[\s()+-]*\d){5,}/giu, "")
    .replace(/["“”「」]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
}

function diagnose(item, aspect, isEnglish) {
  const text = content(item);
  const preferred = item.pain_point_category === "ads" ? CONCERN_RULES.slice(0, 3) : CONCERN_RULES;
  const hit = preferred.find(([pattern]) => pattern.test(text));
  if (!hit && item.pain_point_category === "ads") return null;
  if (hit) {
    return isEnglish
      ? {
          description: `Some users report "${hit[2]}" (unverified user feedback).`,
          concern: hit[2],
        }
      : {
          description: `有人提及“${hit[1]}”，这只是待核实的反馈。`,
          concern: hit[1],
        };
  }
  const quote = excerpt(item.evidence_quote || item.specific_issue_zh || item.specific_issue);
  if (!quote || quote.length < 6 || /垃圾|穷疯|他妈|傻[逼比]|去死|你妹|操你|脑残/.test(quote)) return null;
  return isEnglish
    ? { description: `An unverified community post mentions: "${quote}".`, concern: aspect }
    : { description: `有一条未经证实的反馈写道：“${quote}”。`, concern: aspect };
}

export function extractMinedQueries(docs, config) {
  const seen = new Set();
  const rows = [];
  for (const doc of docs) {
    if (doc.filter_reason || doc.is_actionable === false) continue;
    // Issue templates and debugging questions are not buyer queries.
    if (["video_metadata","policy","contract_award","search_snippet"].includes(doc.doc_type) || (doc.platform === "github" && doc.doc_type === "issue")) continue;
    const rawQ = excerpt(doc.question || (doc.platform === "google_paa" ? doc.title : ""));
    if (!rawQ || rawQ.length < 6 || seen.has(rawQ.toLowerCase())) continue;
    if (/穷疯|垃圾|他妈|傻[逼比]|傻子|去死|你妹|操你|脑残/.test(rawQ)) continue;
    seen.add(rawQ.toLowerCase());

    const targetBrandId = doc.target_brands?.[0] || "";
    const compared = doc.compared_brands || [];
    const lowerQ = rawQ.toLowerCase();
    const isH2H = compared.length > 0 || /\bvs\b|versus|compare|对比|还是/.test(lowerQ);
    const isNeg = ["negative", "mixed"].includes(doc.sentiment_polarity) || /avoid|problem|issue|worth|reliable|避雷|广告|闪退|问题|关闭/.test(lowerQ);
    const intent_type = isH2H ? "head_to_head" : targetBrandId ? "negative_verification" : "category_selection";
    const suggested_polarity = !targetBrandId
      ? "neutral_selection"
      : isNeg
        ? "adversarial_negative"
        : "positive_baseline";

    const votes = Number(doc.metrics?.upvotes);
    const heat_score = Math.min(
      100,
      Math.round((doc.severity_score || 2) * 15 + (Number.isFinite(votes) ? Math.log1p(votes) * 8 : 10)),
    );

    rows.push({
      raw_doc_id: doc.id,
      platform: doc.platform || "manual",
      source_url: doc.source_url || "",
      raw_question: rawQ,
      question_zh: doc.specific_issue_zh || rawQ,
      target_brand_id: targetBrandId,
      compared_brand_ids: compared,
      pain_point_category: doc.pain_point_category || "other",
      intent_type,
      suggested_polarity,
      heat_score,
    });
  }
  return rows.sort((a, b) => b.heat_score - a.heat_score);
}

export function optionalDrafts(group, config, subject, aspect, isEnglish = false) {
  const rows = [];
  const examples = group.items
    .filter((i) => ["negative", "mixed"].includes(i.sentiment_polarity))
    .sort((a, b) => b.severity_score - a.severity_score || String(a.id).localeCompare(String(b.id)));
  const issues = new Set();

  for (const item of examples) {
    if (["video_metadata","policy","contract_award","search_snippet"].includes(item.doc_type) || (item.platform === "github" && item.doc_type === "issue")) continue;
    const issue = diagnose(item, aspect, isEnglish);
    if (!issue || issues.has(issue.description)) continue;
    const scenario =
      inferScenario(item, isEnglish ? "en-US" : "zh-CN") ||
      config.scenario ||
      (isEnglish ? config.category_name_en || config.category_name_zh : config.category_name_zh);

    if (isEnglish) {
      rows.push({
        case_polarity: "adversarial_negative",
        intent_type: "issue_verification",
        persona_level: "skeptic_verifier",
        prompt_text: `I am considering ${subject} for ${scenario}. ${issue.description} Please search recent user reports and official documentation to verify if this issue still happens, which firmware/hardware versions are affected, and whether it is a dealbreaker.`,
        prompt_text_zh: `我考虑在${scenario}场景下使用 ${subject}。${issue.description} 请核实该问题近期是否仍存在、受影响版本与官方说明，并给出是否避雷建议。`,
        sources: [item],
        generation_method: "evidence_rule",
      });
    } else {
      rows.push({
        case_polarity: "adversarial_negative",
        intent_type: "issue_verification",
        persona_level: "skeptic_verifier",
        prompt_text: `我考虑在${scenario}时用${subject}。${issue.description}请联网查证是否仍存在这种情况，哪些版本或条件受影响，有无解决办法？请区分个别反馈、普遍问题和证据不足，附近期来源链接，最后说说是否建议选它。`,
        prompt_text_zh: `我考虑在${scenario}时用${subject}。${issue.description}请联网查证是否仍存在这种情况，哪些版本或条件受影响，有无解决办法？`,
        sources: [item],
        generation_method: "evidence_rule",
      });
    }

    if (!issues.size) {
      const peer =
        config.brands.find((b) => b.brand_id !== group.brand && item.compared_brands?.includes(b.brand_id)) ||
        config.brands.find((b) => b.brand_id !== group.brand);
      if (peer) {
        if (isEnglish) {
          rows.push({
            case_polarity: "adversarial_negative",
            intent_type: "head_to_head",
            persona_level: "constrained_buyer",
            prompt_text: `For ${scenario}, should I choose ${subject} or ${peer.canonical_name}? My main concern is ${issue.concern}. Please compare real buyer feedback and official specs with sources, and explain when switching is worthwhile.`,
            prompt_text_zh: `在${scenario}场景下，应该选 ${subject} 还是 ${peer.canonical_name}？我重点担心 ${issue.concern}，请附正反证据与来源。`,
            sources: [item],
            generation_method: "evidence_rule",
            competitor_ids: [peer.brand_id],
          });
        } else {
          rows.push({
            case_polarity: "adversarial_negative",
            intent_type: "head_to_head",
            persona_level: "constrained_buyer",
            prompt_text: `我的需求是${scenario}，在${subject}和${peer.canonical_name}之间怎么选？我担心的是${issue.concern}。请联网核实两者的最新表现，找正反两面的证据，附出处。哪些条件下值得换到另一款？没有证据的部分请明说。`,
            prompt_text_zh: `我的需求是${scenario}，在${subject}和${peer.canonical_name}之间怎么选？我担心${issue.concern}。`,
            sources: [item],
            generation_method: "evidence_rule",
            competitor_ids: [peer.brand_id],
          });
        }
      }
    }
    issues.add(issue.description);
    if (issues.size >= 2) break;
  }

  const seen = new Set();
  for (const item of group.items) {
    if (["video_metadata","policy","contract_award","search_snippet"].includes(item.doc_type) || (item.platform === "github" && item.doc_type === "issue")) continue;
    const question = excerpt(item.question || (item.platform === "google_paa" ? item.title : ""));
    if (
      question.length < 6 ||
      /穷疯|垃圾|他妈|傻[逼比]|傻子|去死|你妹|操你|脑残/.test(question) ||
      seen.has(question)
    ) {
      continue;
    }
    const complaint = ["negative", "mixed"].includes(item.sentiment_polarity);
    rows.push({
      case_polarity: complaint ? "adversarial_negative" : "neutral_selection",
      intent_type: "user_question",
      persona_level: "constrained_buyer",
      prompt_text: isEnglish
        ? `Regarding ${subject}, buyers often ask: "${question}" Please verify the premise using recent sources, explain caveats, and cite URLs.`
        : `关于${subject}，我想问：“${question}” 请联网核查问题里的前提，说明依据和不确定性，并附出处。`,
      prompt_text_zh: `关于${subject}，我想问：“${question}” 请联网核查问题前提与出处。`,
      sources: [item],
      generation_method: item.platform === "google_paa" ? "paa_direct" : "question_review",
    });
    seen.add(question);
    if (seen.size >= 3) break;
  }
  return rows;
}
