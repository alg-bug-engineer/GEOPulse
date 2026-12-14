window.BCLAssessment = (() => {
  const en = document.documentElement.lang.startsWith("en");
  const t = (zh, english) => en ? english : zh;
  const names = {
    natural: t("自然提及", "Unprompted mentions"), recommended: t("实际推荐", "Verified recommendations"),
    confused: t("品牌错认", "Brand misidentification"), supported: t("引用依据", "Citation evidence")
  };
  const opt = (v, text, current) => {
    const o = document.createElement("option");
    o.value = v;
    if (v === current) o.setAttribute("selected", "");
    o.textContent = text;
    return o.outerHTML;
  };
  function metrics(s) {
    if (!s) return {};
    const pending = n => n ? t(" · 待复核 ", " · awaiting review ") + n : "";
    const reviewedBlind = s.reviewedBlind ?? (s.blind - s.recommendationPending);
    const reviewedNamed = s.reviewedNamed ?? (s.named - s.identityPending);
    return {
      natural: [s.natural, s.blind],
      recommended: [s.confirmedRecommended ?? s.recommended, reviewedBlind, pending(s.blind - reviewedBlind)],
      confused: [s.confirmedConfused ?? s.confused, reviewedNamed, pending(s.named - reviewedNamed)],
      supported: [s.supported, s.supported + s.unsupported, s.total && s.cited != null
        ? t(" · 含正文引用的回答 ", " · answers citing sources ") + s.cited + "/" + s.total : ""]
    };
  }
  function count(item) { return item && item[1] > 0 ? item[0] + "/" + item[1] : "—"; }
  function summary(s) {
    return Object.entries(metrics(s)).map(([k,v]) => names[k] + " " + count(v) + (v[2] || "")).join("　");
  }
  const recommendation = [["pending",t("待判读","Awaiting review")],["yes",t("明确推荐","Explicitly recommended")],["no",t("未推荐","No recommendation")]];
  const identity = [["pending",t("待判读","Awaiting review")],["correct",t("身份相符","Correct identity")],["confused",t("品牌错认","Wrong entity")],["unverified",t("回答无法确认身份","Answer cannot establish identity")]];
  const evidence = [["pending",t("引文支持情况未核实","Source support unverified")],["supported",t("来源支持所选断言","Source supports selected claim")],["unsupported",t("来源不支持所选断言","Source does not support selected claim")]];
  const label = (options,key) => options.find(x => x[0] === key)?.[1] || "—";
  function isDirectCitation(c) {
    if ((c?.citeType ?? c?.type ?? "cited") !== "cited" || ["search","search_only","retrieved_only"].includes(c?.type)) return false;
    try {
      const url = new URL(c.url);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
    } catch { return false; }
  }
  function detail(snap, r, i, editable) {
    const a = snap.recordAssessments?.[i];
    if (!a) return "";
    if (a.valid === false) return '<div class="muted">' + t("未取得有效回答，不计入统计", "No valid answer. Excluded from metrics.") + '</div>';
    const links = (r.citations || []).filter(isDirectCitation);
    const claim = a.quote ? '<blockquote>' + BCL.esc(a.quote) + '</blockquote>' : "";
    let replay = "";
    if (editable && r.conversationUrl) {
      try {
        const u = new URL(r.conversationUrl);
        const routes = {"www.doubao.com":/^\/chat\/\d+$/, "www.kimi.com":/^\/chat\/[^/]+$/, "kimi.moonshot.cn":/^\/chat\/[^/]+$/,
          "chat.deepseek.com":/^\/a\/chat\/s\/[^/]+$/, "yuanbao.tencent.com":/^\/chat\/[^/]+\/[^/]+$/,
          "chatgpt.com":/^\/c\/[^/]+$/, "www.perplexity.ai":/^\/search\/[^/]+$/, "perplexity.ai":/^\/search\/[^/]+$/};
        if (u.protocol === "https:" && routes[u.hostname]?.test(u.pathname)) {
          const link = document.createElement("a");
          link.href = u.href;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = t("打开平台原对话", "Open original conversation");
          replay = link.outerHTML;
        }
      } catch { /* Older records may lack a conversation permalink. */ }
    }
    const source = links.some(c=>c.url === a.source) ? '<span>' + BCL.esc(a.source) + '</span>' : "";
    const select = (key, title, options, value) => '<label>' + title + ' <select style="max-width:100%" name="' + key + '">' + options.map(([v,l])=>opt(v,l,value)).join("") + '</select></label>';
    const tags = [a.named ? t("点名题","Branded prompt") : t("非点名题","Unbranded prompt"),
      label(recommendation,a.recommendation), ...(a.named ? [label(identity,a.identity)] : []),
      links.length ? label(evidence,a.evidence) : t("未采到正文引用","No direct citations")];
    return '<div class="muted">' + tags.join(" · ") + '</div>' + claim + source + replay + (!editable ? "" :
      '<details><summary>' + t("核对这条回答","Review this answer") + '</summary><form class="assessment-form" data-idx="'+i+'" style="display:grid;gap:8px;padding:12px 0">' +
      select("recommendation",names.recommended,a.mentioned ? recommendation : recommendation.filter(([v])=>v !== "yes"),a.recommendation) +
      (a.named ? select("identity",names.confused,identity,a.identity) : "") +
      (links.length ? select("evidence",names.supported,evidence,a.evidence) + select("source",t("核验文章","Reviewed source"),[["","—"],...links.map(c=>[c.url,c.url])],a.source || "") : "") +
      '<label>' + t("回答原句","Exact excerpt") + '<textarea name="quote" maxlength="2000">' + BCL.esc(a.quote || "") + '</textarea></label><button class="btn btn-outline" type="submit">' +
      t("保存复核","Save review") + '</button></form></details>');
  }
  return {names,metrics,count,summary,detail};
})();
