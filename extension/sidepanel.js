const $ = (id) => document.getElementById(id);
const list = $("history");
let items = [];
let queue;
let currentConfig = { ...defaults };
let requestId = 0;
let pending = "";
let uncertain = false;
let queueRevision = 0;
let scheduleEdited = false;
let saving = false;
let cooldown = 0;

function notice(text = "") {
  $("notice").textContent = text;
}

// The worker may sleep, or it may have accepted a request before losing its reply.
// A missing acknowledgement must not submit a second copy of a batch.
async function request(op, data = {}, timeout = 12000) {
  let timer;
  try {
    const reply = await Promise.race([
      chrome.runtime.sendMessage({ type: "queue", op, ...data }),
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Error(
                op === "probe"
                  ? "页面检查超时，未发送问题。请检查网络和扩展的网站访问权限，再重新检查。"
                  : "后台未及时响应，请核实任务进度，勿重复发送。",
              ),
            ),
          timeout,
        );
      }),
    ]);
    if (reply == null || reply === false)
      throw Error("后台未确认操作，请核对队列状态。");
    return reply;
  } catch (error) {
    if (
      /extension context invalidated|receiving end does not exist/i.test(
        error.message,
      )
    )
      throw Error("无法连接扩展后台，请关闭并重新打开侧边栏。");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// A reader tab points only to a local capture key. Keep the worker's trusted
// sender URL and avoid retaining private questions in browser history.
const requestedRecord = new URLSearchParams(location.hash.slice(1)).get("read");
if (requestedRecord) history.replaceState(null, "", location.pathname);
const domestic = ["豆包", "DeepSeek", "腾讯元宝", "Kimi"];
const marks = new Map([
  ["豆包", ["豆", "sky"]],
  ["DeepSeek", ["D", "blue"]],
  ["腾讯元宝", ["元", "green"]],
  ["Kimi", ["K", "navy"]],
  ["ChatGPT", ["G", "teal"]],
  ["Perplexity", ["P", "slate"]],
]);
function platformMark(el, platform) {
  const [mark, hue] = marks.get(platform) || ["·", "slate"];
  el.className = "mark " + hue;
  el.textContent = mark;
  el.setAttribute("aria-hidden", "true");
}
function icon(parent, name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#ic-" + name);
  svg.append(use);
  parent.prepend(svg);
}
let toastId;
function toast(text) {
  clearTimeout(toastId);
  $("toast").textContent = text;
  $("toast").hidden = false;
  toastId = setTimeout(() => ($("toast").hidden = true), 2600);
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("已复制");
  } catch {
    toast("浏览器未允许复制，请选中文字手动复制");
  }
}
let currentView = "collect";
let collectY = 0,
  finderY = 0,
  returnButton;
function view(target) {
  if (target !== "finder") closePreview();
  if (currentView === "collect") collectY = window.scrollY;
  if (currentView === "finder") finderY = window.scrollY;
  currentView = target;
  const collecting = target === "collect";
  $("collect").hidden = !collecting;
  $("library").hidden = collecting || target === "organic";
  $("organic").hidden = target !== "organic";
  $("goOrganic").setAttribute("aria-pressed", String(target === "organic"));
  $("finder").hidden = target !== "finder";
  $("reader").hidden = target !== "reader";
  $("goCollect").setAttribute("aria-pressed", String(collecting));
  $("goLibrary").setAttribute("aria-pressed", String(!$("library").hidden));
  $("liveStatus").dataset.view = target;
  if (target === "finder") {
    list.selectedIndex = -1;
    drawResults();
  }
  window.scrollTo(0, collecting ? collectY : target === "finder" ? finderY : 0);
}
$("goCollect").onclick = () => {
  if (currentView === "collect") window.scrollTo(0, 0);
  else view("collect");
};
$("goLibrary").onclick = () => view("finder");
$("back").onclick = () => {
  view("finder");
  const target = Array.from($("results").children).find(
    (b) => b.dataset.id === returnButton,
  );
  (target || $("search")).focus({ preventScroll: true });
};
$("top").onclick = () => window.scrollTo(0, 0);
$("goSettings").onclick = () => {
  view("collect");
  $("preferences").open = true;
  $("preferences").scrollIntoView({ block: "start" });
  $("preferences").querySelector("summary").focus({ preventScroll: true });
};
new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty(
    "--header",
    Math.ceil(entry.target.getBoundingClientRect().height) + "px",
  );
}).observe($("liveStatus"));
$("expand").onclick = async () => {
  if (!archive.has(list.value)) return;
  try {
    await chrome.tabs.create({
      url:
        chrome.runtime.getURL("sidepanel.html") +
        "#read=" +
        encodeURIComponent(list.value),
    });
  } catch {
    toast("未能打开阅读页，请留在侧栏查看");
  }
};
$("expand").hidden = !!requestedRecord;
for (const [platform, url] of Object.entries(destinations)) {
  const row = add($("platforms"), "div", "");
  const label = add(row, "label", "");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.value = platform;
  label.append(input);
  platformMark(add(label, "span", ""), platform);
  label.append(platform);
  const status = add(row, "small", "");
  add(status, "span", "未检查");
  add(status, "span", "");
  add(status, "span", "").className = "recent";
  const link = add(row, "a", "");
  icon(link, "out");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = "打开官网 · " + platform;
  link.setAttribute("aria-label", link.title);
}
for (const platform of Object.keys(archiveDestinations)) {
  const label = canBatch(platform) ? platform : platform + "（历史）";
  $("platformFilter").add(new Option(label, platform));
}
const boxes = [...$("platforms").querySelectorAll("input")];
function selection() {
  return boxes.filter((b) => b.checked && canBatch(b.value)).map((b) => b.value);
}
function questions() {
  return $("prompts")
    .value.split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}
const reports = new Map();
let draftChanged = false;
function probeSummary() {
  const selected = selection();
  const checked = selected.map((p) => reports.get(p)).filter(Boolean);
  const ok = checked.filter((r) => r.ok && r.signal).length;
  $("probeSummary").textContent = checked.length
    ? "已识别登录且可输入 " +
      ok +
      " / " +
      selected.length +
      (checked.length < selected.length
        ? " · 未检查 " + (selected.length - checked.length)
        : "")
    : "沿用浏览器登录，检查不会发问。";
}
function estimate() {
  const count = questions().length;
  const selected = selection().length;
  $("all").textContent = selected === boxes.length ? "取消全选" : "全选";
  $("selectionCount").textContent = selected + " / " + boxes.length;
  $("estimate").textContent =
    count + " 个问题 × " + selected + " 个平台，共 " + count * selected + " 项";
  $("clearDraft").hidden = !$("prompts").value;
  probeSummary();
}
function editDraft() {
  estimate();
  draftChanged = true;
  if ($("notice").textContent.startsWith("请先勾选")) notice();
  chrome.storage.session
    .set({
      collectorDraft: { platforms: selection(), text: $("prompts").value },
    })
    .catch(() => notice("草稿暂时无法保存，关闭侧栏前请先复制问题。"));
}
chrome.storage.session
  .get("collectorDraft")
  .then(({ collectorDraft: d }) => {
    if (draftChanged || !d) return;
    const selected = Array.isArray(d.platforms) ? d.platforms.filter(canBatch) : [];
    for (const b of boxes) b.checked = selected.includes(b.value);
    $("prompts").value = d.text;
    estimate();
    if (selected.length !== d.platforms?.length) editDraft();
  })
  .catch(() => notice("暂时无法读取上次草稿"));
$("all").onclick = () => {
  const all = selection().length === boxes.length;
  for (const b of boxes) b.checked = !all;
  editDraft();
};
$("domestic").onclick = () => {
  for (const b of boxes) b.checked = domestic.includes(b.value);
  editDraft();
};
$("clearDraft").onclick = () => {
  if (
    $("prompts").value &&
    !confirm("清空输入框中的问题？已创建的任务不受影响。")
  )
    return;
  $("prompts").value = "";
  editDraft();
  $("prompts").focus();
};
$("platforms").onchange = $("prompts").oninput = editDraft;
$("file").onchange = async () => {
  const file = $("file").files[0];
  if (!file) return;
  try {
    const text = await file.text();
    if ($("prompts").value.trim() && !confirm("用导入的文本替换当前问题列表？"))
      return;
    $("prompts").value = text;
    editDraft();
  } catch (error) {
    notice("导入失败 · " + error.message);
  } finally {
    $("file").value = "";
  }
};
estimate();
function showReadiness(box, report) {
  const status = box.closest("div").querySelector("small");
  const [account, detail] = status.children;
  if (!report || reports.get(box.value)?.at > report.at) return;
  reports.set(box.value, report);
  account.textContent = report.account;
  account.title = report.signal ? "识别依据 · " + report.signal : "";
  account.className =
    report.ok && report.signal ? "positive" : report.ok ? "" : "issue";
  detail.textContent = report.detail + " · " + formatTime(report.at);
  probeSummary();
}
function readReports(values) {
  for (const b of boxes) showReadiness(b, values["readiness:" + b.value]);
}
chrome.storage.session
  .get(boxes.map((b) => "readiness:" + b.value))
  .then(readReports);
chrome.storage.session.onChanged.addListener((changes) => {
  for (const b of boxes)
    showReadiness(b, changes["readiness:" + b.value]?.newValue);
});
let probing = false;
$("stopProbe").onclick = () => {
  probing = false;
  $("stopProbe").disabled = true;
  $("probe").textContent = "完成当前检查后停止";
};
$("probe").onclick = async () => {
  const selected = boxes.filter((b) => b.checked && canBatch(b.value));
  if (!selected.length) {
    notice("请先勾选要检查的平台。");
    return;
  }
  notice();
  probing = true;
  $("stopProbe").hidden = $("stopProbe").disabled = false;
  $("probe").disabled = true;
  try {
    for (const [i, box] of selected.entries()) {
      if (!probing) break;
      $("probe").textContent = "检查中 " + (i + 1) + " / " + selected.length;
      const status = box.closest("div").querySelector("small");
      status.children[0].className = "";
      status.children[0].textContent = "检查中…";
      status.children[1].textContent = "";
      const previous = reports.get(box.value);
      try {
        // Allow the worker to finish the last page check and a safe close.
        const report = await request("probe", { platform: box.value }, 35000);
        if (typeof report !== "object")
          throw Error("请在扩展管理页重新加载插件");
        showReadiness(box, report);
      } catch (error) {
        // storage.onChanged may already have delivered a result while the
        // worker is checking whether the temporary tab can be closed.
        if (reports.get(box.value) !== previous) continue;
        showReadiness(box, {
          at: Date.now(),
          account: "检查失败",
          detail: error.message,
        });
      }
    }
  } finally {
    probing = false;
    $("stopProbe").hidden = true;
    $("probe").disabled = false;
    $("probe").textContent = "检查所选平台";
  }
};
$("batch").onclick = () => {
  const platforms = selection(),
    prompts = questions();
  if (!platforms.length || !prompts.length) {
    notice("请先勾选平台并输入问题。");
    return;
  }
  if (scheduleEdited || saving) {
    $("goSettings").click();
    notice("调度设置有未保存的修改，请先保存或恢复默认值。");
    return;
  }
  if (
    !confirm(
      "将向 " +
        platforms.join("、") +
        " 自动发送 " +
        prompts.length +
        " 个问题，每题独立对话。共 " +
        prompts.length * platforms.length +
        " 项。\n\n首题 · " +
        prompts[0].slice(0, 180) +
        "\n\n确认开始？",
    )
  )
    return;
  window.scrollTo(0, 0);
  visibleLimit = 50;
  command("batch", { platforms, prompts });
};
function add(root, tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  root.append(el);
  return el;
}
// Normalize old snapshots as well as new captures without mutating the archive.
function cleanEvidenceUrl(value) {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return "";
    url.username = url.password = "";
    url.hash =
      typeof collectorSafeHash === "function"
        ? collectorSafeHash(url.hash)
        : "";
    // Some auto-linked documents absorb a full-width separator followed
    // by the next title (e.g. .pdf；DB4403/T). Leave query values alone.
    url.pathname = url.pathname.replace(
      /(\.(?:pdf|docx?|xlsx?|html?))(?:%EF%BC%9B|%EF%BC%8C|%E3%80%82).*$/i,
      "$1",
    );
    for (const key of [...url.searchParams.keys()]) {
      if (
        /key|token|auth|session|sign|cookie|password|secret|^utm_|^(code|did|iid|u_code|flow_extra|device_id|share_app_id|gclid|fbclid)$/i.test(
          key,
        )
      )
        url.searchParams.delete(key);
    }
    return url.href;
  } catch {
    return "";
  }
}
function distinctText(values = []) {
  return [...new Set(values.filter((s) => typeof s === "string" && s.trim()))];
}
function cleanResults(results = [], ranked = false) {
  const unique = new Map();
  for (const result of results) {
    const url = cleanEvidenceUrl(result?.url);
    if (!url) continue;
    const title = /^https?:\/\//i.test(result.title)
      ? cleanEvidenceUrl(result.title)
      : result.title;
    const key = ranked && result.rank != null ? result.rank + "\n" + url : url;
    if (!unique.has(key)) unique.set(key, { ...result, title, url });
    const row = unique.get(key);
    if (!row.title || row.title === url) row.title = title || row.title;
    row.snippet ||= result.snippet;
    row.rank ??= result.rank;
  }
  return [...unique.values()];
}
function cleanSearch(search) {
  const results = cleanResults(search.results, true);
  const expected =
    Number.isInteger(search.expected) && search.expected >= 0
      ? search.expected
      : null;
  const normalized = {
    ...search,
    queries: distinctText(search.queries),
    summaries: distinctText(search.summaries),
    results,
    expected,
    complete:
      !!search.complete && (expected == null || expected === results.length),
  };
  if (searchCoverage(normalized).missing) normalized.complete = false;
  return normalized;
}
function cleanTurn(turn, cleanLabel) {
  const links = [];
  const index = new Map();
  const refs = turn.links.map((link) => {
    const url = cleanEvidenceUrl(link.url);
    if (!url) return undefined;
    const label = cleanLabel(link.label);
    const title = cleanLabel(link.title);
    if (!index.has(url)) {
      index.set(url, links.length);
      const row = { ...link, label, title, url };
      if (link.occurrences) row.occurrences = sourceLocations(link);
      links.push(row);
    } else {
      const existing = links[index.get(url)];
      if (link.citation) {
        existing.kind = "citation";
        existing.citation = true;
      }
      if (!existing.title || existing.title === url)
        existing.title = title || existing.title;
      if (!existing.label || existing.label === url)
        existing.label = label || existing.label;
      existing.rank ??= link.rank;
      const locations = sourceLocations({
        ...existing,
        occurrences: [
          ...(existing.occurrences || []),
          ...sourceLocations(link),
        ],
      });
      if (locations.length) {
        existing.occurrences = locations;
        existing.position = locations[0].position;
        existing.anchorText = locations[0].anchorText;
      }
    }
    return index.get(url);
  });
  // A repeated URL can occur at several places in the same answer. Rebind
  // each inline marker without modifying the stored conversation.
  function remap(node) {
    if (!node || typeof node === "string") return node;
    const out = { ...node, children: node.children.map(remap) };
    if (node.ref != null) out.ref = refs[node.ref];
    return out;
  }
  const out = { ...turn, links, tree: remap(turn.tree) };
  if (turn.search) out.search = cleanSearch(turn.search);
  return out;
}
function cleanCandidate(value) {
  const url = cleanEvidenceUrl(value);
  if (!url) return "";
  // A stream packet may end partway through a host, such as "www.webo".
  const host = new URL(url).hostname.replace(/^www\./i, "");
  return host.includes(".") ? url : "";
}
function cleanRecordUrls(record) {
  const cleanLabel = (value) =>
    /^https?:\/\//i.test(value) ? cleanEvidenceUrl(value) : value;
  return {
    ...record,
    page: cleanEvidenceUrl(record.page),
    turns: record.turns.map((turn) => cleanTurn(turn, cleanLabel)),
    evidence: (record.evidence || []).map((event) => ({
      ...event,
      queries: distinctText(event.queries),
      summaries: distinctText(event.summaries),
      urls: (event.urls || []).map(cleanCandidate).filter(Boolean),
      results: cleanResults(event.results),
    })),
  };
}
function sameConversation(record, other) {
  if (record.platform !== other.platform) return false;
  if (record.taskId) return record.taskId === other.taskId;
  if (other.taskId) return false;
  if (!record.session) return record === other;
  return record.session === other.session && record.page === other.page;
}
function selectedRecord() {
  return recordWithEvidence(archive.get(list.value), items);
}
// A search drawer can disappear before the final answer snapshot. Keep prior
// cards from this same turn, but never attach them to a different question.
function turnHistory(turn, index, record, snapshots) {
  const searches = snapshots.flatMap((r) => {
    const old = r.turns[index];
    if (!old?.search || old.role !== turn.role) return [];
    const question = record.turns[index - 1];
    if (question?.role === "user" && r.turns[index - 1]?.text !== question.text)
      return [];
    return [cleanSearch(old.search)];
  });
  if (!searches.length) return turn;
  // Prefer the newest verified list with the current declared size. If all
  // lists are partial, use older cards only for ranks still missing.
  const kind = searches.find((s) => s.kind)?.kind;
  const lists = searches.filter((s) => !s.kind || s.kind === kind);
  const expected = lists.find((s) => s.expected != null)?.expected ?? null;
  const full = lists.find(
    (s) => s.complete && (expected == null || s.results.length === expected),
  );
  const claimed = new Set();
  const results = [];
  for (const list of full ? [full] : lists) {
    for (const result of list.results)
      if (!claimed.has(result.rank)) results.push(result);
    for (const result of list.results)
      if (result.rank != null) claimed.add(result.rank);
  }
  const search = cleanSearch({
    ...(full || lists[0]),
    kind,
    expected,
    queries: searches.flatMap((s) => s.queries || []),
    summaries: searches.flatMap((s) => s.summaries || []),
    results,
  });
  // Current order takes precedence. Older cards can fill a missing rank.
  if (search.results.every((r) => Number.isInteger(r.rank)))
    search.results.sort((a, b) => a.rank - b.rank);
  if (!turn.search || (full && full !== searches[0])) search.fromHistory = true;
  return { ...turn, search };
}
function recordWithEvidence(record, history) {
  if (!record) return;
  const path = new URL(record.page).pathname;
  const snapshots = history
    .map(([, r]) => r)
    .filter((r) => r.at <= record.at && sameConversation(record, r));
  const evidence = snapshots
    .flatMap((r) =>
      (r.evidence || []).filter(
        (e) =>
          e.at <= record.at && (record.taskId || !e.path || e.path === path),
      ),
    )
    .sort((a, b) => a.at - b.at);
  const view = cleanRecordUrls({ ...record, evidence });
  view.turns = view.turns.map((turn, index) =>
    turnHistory(turn, index, record, snapshots),
  );
  // Preserve per-turn searches separately. Only suppress repeated stream
  // events, never promote unbound stream URLs to verified search results.
  const searches = view.turns.flatMap((t) => t.search || []);
  const queries = new Set(searches.flatMap((s) => s.queries));
  const summaries = new Set(searches.flatMap((s) => s.summaries));
  const results = new Map(
    searches.flatMap((s) => s.results.map((r) => [r.url, r])),
  );
  function unseen(set, text) {
    if (set.has(text)) return false;
    set.add(text);
    return true;
  }
  for (const e of view.evidence) {
    e.queries = e.queries.filter((q) => unseen(queries, q));
    e.summaries = e.summaries.filter((s) => unseen(summaries, s));
    e.results = e.results.filter((r) => {
      const previous = results.get(r.url);
      if (previous) {
        previous.snippet ||= r.snippet;
        previous.title ||= r.title;
        return false;
      }
      results.set(r.url, r);
      return true;
    });
  }
  // A URL may arrive before the final citation or search card. Resolve these
  // stronger sources first, then keep only the first occurrence of each extra.
  const seen = new Set(view.turns.flatMap((t) => t.links.map((l) => l.url)));
  for (const url of results.keys()) seen.add(url);
  // Do not show a bare host fragment alongside its full citation.
  const origins = new Set([...seen].map((url) => new URL(url).origin + "/"));
  view.evidence = view.evidence.filter((e) => {
    e.urls = e.urls.filter((url) => {
      if (seen.has(url) || origins.has(url)) return false;
      seen.add(url);
      return true;
    });
    return (
      e.queries.length ||
      e.summaries.length ||
      e.urls.length ||
      e.results.length
    );
  });
  return view;
}
function linkLabel(link) {
  return [
    ...new Set(
      [link.title, link.label].filter((text) => text && text !== link.url),
    ),
  ].join(" · ");
}
function sourceNotes(link) {
  const notes = [];
  if (link.rank != null) notes.push("搜索序号 " + link.rank);
  for (const location of sourceLocations(link)) {
    const label =
      location.position == null ? "回答片段" : "字符偏移 " + location.position;
    notes.push(
      label + (location.anchorText ? " · " + location.anchorText : ""),
    );
  }
  return notes;
}
function sourceMarker(sup, index, link) {
  const mark = add(sup, "button", "〔" + (index + 1) + "〕");
  mark.dataset.index = index;
  mark.className = "ref";
  mark.title = link.url;
  mark.setAttribute(
    "aria-label",
    "定位来源 " + (index + 1) + " · " + new URL(link.url).hostname,
  );
}
// A text-only snapshot has no semantic marker nodes. Attach markers at the
// original offsets without changing the text copied or exported by the user.
function replayText(body, turn) {
  const text = turn.text || "";
  const marks = [];
  turn.links.forEach((link, index) => {
    for (const { position, anchorText } of sourceLocations(link)) {
      if (position == null || position > text.length) continue;
      const at = text.startsWith(anchorText, position)
        ? position + anchorText.length
        : position;
      marks.push({ at, index, link });
    }
  });
  let start = 0;
  for (const { at, index, link } of marks.sort((a, b) => a.at - b.at)) {
    body.append(text.slice(start, at));
    sourceMarker(add(body, "sup", ""), index, link);
    start = at;
  }
  body.append(text.slice(start));
}
function externalLink(parent, url) {
  const anchor = add(parent, "a", url);
  anchor.href = url;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  return anchor;
}
function printDate(at) {
  return new Date(at).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}
function renderSources(box, links) {
  if (!links.length) return;
  const details = add(box, "details", "");
  details.className = "sources";
  add(details, "summary", "引用与链接 · " + links.length);
  const rows = links.map((link, i) => {
    const row = add(details, "div", "");
    row.tabIndex = -1;
    const type = link.citation
      ? "引用"
      : link.kind === "result"
        ? "搜索结果"
        : "链接";
    add(
      row,
      "strong",
      i +
        1 +
        ". " +
        type +
        " · " +
        (linkLabel(link) || new URL(link.url).hostname),
    );
    externalLink(row, link.url);
    for (const text of sourceNotes(link)) add(row, "p", text);
    return row;
  });
  // A source marker only reveals local data. Opening a third-party site
  // requires a separate, explicit click on the displayed destination.
  for (const btn of box.querySelectorAll(".ref")) {
    btn.onclick = () => {
      details.open = true;
      const row = rows[Number(btn.dataset.index)];
      const old = details.querySelector(".returnMark");
      if (old) old.remove();
      const back = add(row, "button", "返回正文 ↑");
      back.className = "quiet returnMark";
      back.onclick = () => {
        btn.focus({ preventScroll: true });
        btn.scrollIntoView({ block: "center" });
        back.remove();
      };
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "center" });
    };
  }
}
function resultLabel(result) {
  const title = result.title || new URL(result.url).hostname;
  return result.rank == null ? title : result.rank + ". " + title;
}
function renderEvidence(root, events, search) {
  if (!events.length) return;
  const box = add(root, "details", "");
  box.className = "research";
  if (search) {
    const coverage = searchCoverage(search);
    const summary = add(
      box,
      "summary",
      (search.kind || "搜索结果") + " · " + coverage.text,
    );
    if (!search.complete) summary.className = "sourceWarning";
    if (!search.queries.length)
      add(box, "p", "本轮列表未记录搜索词，可另查对话流中的搜索记录。");
  } else {
    const words = new Set(events.flatMap((e) => e.queries)).size;
    add(
      box,
      "summary",
      "搜索记录 · " +
        events.length +
        " 组" +
        (words ? " · 明确检索词 " + words + " 条" : " · 未观察到明确检索词"),
    );
    add(box, "p", "这些搜索信息未绑定到具体回答，未必被正文引用。");
  }
  for (const e of events) {
    const row = add(box, "div", "");
    row.className = "evidence";
    if (e.at) add(row, "time", formatTime(e.at));
    for (const q of e.queries) add(row, "strong", "搜索 · " + q);
    for (const s of e.summaries) add(row, "p", searchNoteType(s) + " · " + s);
    for (const r of e.results) {
      add(row, "strong", (search ? "" : "搜索结果 · ") + resultLabel(r));
      externalLink(row, r.url);
      if (r.snippet) add(row, "p", r.snippet);
    }
    for (const url of e.urls || []) {
      add(row, "span", "候选链接 · ");
      externalLink(row, url);
    }
  }
}
function relatedReplies(record) {
  const root = $("samePrompt");
  root.replaceChildren();
  const question = record.turns.find((t) => t.role === "user")?.text?.trim();
  const matches = new Map();
  if (question && record.taskId) {
    for (const [key, r] of items) {
      if (
        !r.taskId ||
        matches.has(r.platform) ||
        !r.turns.some((t) => t.role === "assistant" && t.text)
      )
        continue;
      if (r.turns.find((t) => t.role === "user")?.text?.trim() === question)
        matches.set(r.platform, key);
    }
  }
  root.hidden = matches.size < 2;
  if (root.hidden) return;
  add(root, "span", "同题");
  for (const platform of Object.keys(archiveDestinations)) {
    if (!matches.has(platform)) continue;
    const key = matches.get(platform);
    const btn = add(root, "button", platform);
    btn.setAttribute("aria-pressed", String(platform === record.platform));
    btn.title = "同一问题的最近回答 · " + printDate(archive.get(key).at);
    btn.onclick = () => {
      openRecord(key);
      const current = $("samePrompt").querySelector("[aria-pressed=true]");
      if (current) current.focus({ preventScroll: true });
    };
  }
}
function refreshVersions() {
  const source = archive.get(list.value);
  relatedReplies(source);
  const versions = $("versions");
  versions.replaceChildren();
  if (!source) return;
  const series = items.filter(([, r]) => sameConversation(source, r));
  for (const [i, [key, r]] of series.entries()) {
    const opt = new Option(
      "快照 " +
        (series.length - i) +
        "/" +
        series.length +
        " · " +
        formatTime(r.at),
      key,
    );
    versions.add(opt);
    opt.selected = key === list.value;
  }
  versions.hidden = series.length === 1;
  versions.parentElement.hidden = versions.hidden && $("samePrompt").hidden;
  const next = series[0]?.[0];
  $("newer").hidden = !next || next === list.value;
  $("newer").textContent = "查看最新快照 ↑";
  $("newer").onclick = () => openRecord(next);
}
function render() {
  const root = document.querySelector("section");
  root.replaceChildren();
  const record = selectedRecord();
  $("remove").disabled = $("markdown").disabled = !record;
  if (!record) return;
  platformMark($("recordMark"), record.platform);
  $("recordName").textContent = record.platform;
  $("recordTime").textContent = printDate(record.at);
  const origin = $("origin");
  origin.hidden = !record.page;
  if (record.page) {
    origin.href = record.page;
    origin.title = record.page;
    origin.textContent =
      record.page === archiveDestinations[record.platform] ? "官网 ↗" : "原对话 ↗";
  }
  $("note").textContent = isRunning(record)
    ? "采集中 · 当前快照已固定，后续内容将另存为新快照。"
    : "";
  refreshVersions();
  for (const t of record.turns) {
    const box = add(root, "article", "");
    const user = t.role === "user";
    box.className = user ? "user" : "assistant";
    const line = add(box, "div", "");
    line.className = "turnLine";
    add(line, "strong", user ? "提问" : record.platform + " 的回答");
    const copy = add(line, "button", user ? "复制问题" : "复制回答");
    copy.className = "quiet";
    icon(copy, "copy");
    copy.onclick = () => copyText(t.text || body.innerText);
    const body = add(box, "div", "");
    body.className = "prose";
    if (t.tree) replay(body, t.tree, t.links);
    if (!body.hasChildNodes()) replayText(body, t);
    if (t.missingSources > 0) {
      add(
        box,
        "p",
        "来源未收全 · 平台标示的引用中有 " +
          t.missingSources +
          " 项未能匹配，请在原对话中核对。",
      ).className = "sourceWarning";
    }
    renderSources(box, t.links);
    if (t.search) renderEvidence(box, [t.search], t.search);
  }
  renderEvidence(root, record.evidence);
  if (!record.turns.some((t) => t.role === "assistant" && t.text)) {
    add(root, "p", "此快照还没有回答，可切换到较新的快照查看。");
  }
}
function replay(root, node, links) {
  if (!node) return;
  if (typeof node === "string") {
    root.append(document.createTextNode(node));
    return;
  }
  if (
    !/^(p|br|hr|h[1-6]|strong|b|em|i|s|del|ul|ol|li|pre|code|blockquote|table|thead|tbody|tr|th|td|sup|sub|mark|div|span)$/.test(
      node.tag,
    )
  )
    return;
  if (node.tag === "table") {
    root = add(root, "div", "");
    root.className = "tableScroll";
    root.tabIndex = 0;
    root.setAttribute("aria-label", "回答表格，可横向滚动");
  }
  if (node.tag === "pre") {
    const frame = add(root, "div", "");
    frame.className = "snippet";
    const copy = add(frame, "button", "复制代码");
    copy.onclick = () => copyText(el.textContent);
    root = frame;
  }
  const el = add(root, node.tag, "");
  const link = links[node.ref];
  const marker =
    link &&
    link.citation &&
    node.children.length === 1 &&
    typeof node.children[0] === "string" &&
    /^\s*[\[【〔]?\d+[\]】〕]?\s*$/.test(node.children[0]);
  if (!marker) for (const c of node.children) replay(el, c, links);
  if (link) {
    const sup = node.tag === "sup" ? el : add(el, "sup", "");
    sourceMarker(sup, node.ref, link);
  }
}
const archive = new Map();
let pinned = "",
  groups = [],
  resultLimit = 40,
  archiveError = "",
  archiveLoaded = false;
function isRunning(r) {
  return !!r.taskId && queue?.items?.some((t) => t.id === r.taskId);
}
function updateAnswerLinks() {
  for (const box of boxes) {
    const found = items.find(
      ([, r]) =>
        r.platform === box.value &&
        r.taskId &&
        r.turns?.some((t) => t.role === "assistant" && t.text),
    );
    const last = box.closest("div").querySelector(".recent");
    if (!found) {
      last.replaceChildren();
      continue;
    }
    const btn = last.firstElementChild || add(last, "button", "");
    if (!btn.firstChild) icon(btn, "chat");
    btn.title =
      (isRunning(found[1]) ? "采集中快照" : "最近回答") +
      " · " +
      box.value +
      " · " +
      printDate(found[1].at);
    btn.setAttribute("aria-label", btn.title);
    btn.onclick = () => openRecord(found[0]);
  }
  if (currentView === "reader" && archive.has(list.value)) {
    $("note").textContent = isRunning(archive.get(list.value))
      ? "采集中 · 当前快照已固定，后续内容将另存为新快照。"
      : "";
  }
}
const searchCache = new WeakMap();
let matchedRecords = [];
let batchRecords = [];
let exporting = false;
function searchable(r) {
  if (!searchCache.has(r)) {
    searchCache.set(
      r,
      [
        r.platform,
        ...r.turns.flatMap((t) => [
          t.text,
          ...(t.search?.queries || []),
          ...(t.search?.summaries || []),
          ...(t.search?.results || []).flatMap((result) => [
            result.title,
            result.snippet,
            cleanEvidenceUrl(result.url),
          ]),
          ...t.links.flatMap((l) => [
            l.label,
            l.title,
            ...sourceLocations(l).map((point) => point.anchorText),
            cleanEvidenceUrl(l.url),
          ]),
        ]),
        ...(r.evidence || []).flatMap((e) => [
          ...e.queries,
          ...e.summaries,
          ...e.urls.map(cleanCandidate),
          ...e.results.flatMap((result) => [
            result.title,
            result.snippet,
            cleanEvidenceUrl(result.url),
          ]),
        ]),
      ]
        .join(" ")
        .toLowerCase(),
    );
  }
  return searchCache.get(r);
}
function updateBatchFilter() {
  const filter = $("batchFilter");
  const previous = filter.value;
  const batches = new Map();
  let legacy = 0;
  for (const [[, r]] of groups) {
    if (!r.batchId) {
      legacy++;
      continue;
    }
    if (!batches.has(r.batchId))
      batches.set(r.batchId, { at: r.batchAt || r.at, count: 0 });
    batches.get(r.batchId).count++;
  }
  const options = [new Option("全部批次", "")];
  for (const [id, batch] of [...batches].sort((a, b) => b[1].at - a[1].at)) {
    options.push(
      new Option(printDate(batch.at) + " · " + batch.count + " 条对话", id),
    );
  }
  if (legacy)
    options.push(new Option("无批次信息 · " + legacy + " 条对话", "legacy"));
  // Never broaden an active filter when the last matching record is deleted.
  if (previous && !options.some((o) => o.value === previous))
    options.push(new Option("原批次已无记录", previous));
  filter.replaceChildren(...options);
  filter.value = previous;
  filter.hidden = !batches.size && !previous;
}
function drawResults() {
  const query = $("search").value.trim().toLowerCase();
  const platform = $("platformFilter").value;
  const batch = $("batchFilter").value;
  const filtered = !!(query || platform || batch);
  const results = $("results");
  const frag = document.createDocumentFragment();
  matchedRecords = [];
  for (const group of groups) {
    if (platform && group[0][1].platform !== platform) continue;
    if (batch && (group[0][1].batchId || "legacy") !== batch) continue;
    const match = query
      ? group.find(([, r]) => searchable(r).includes(query))
      : group[0];
    if (!match) continue;
    // Limit rendering, never the Excel export. Use the exact version shown
    // in the results, including a historical keyword hit.
    matchedRecords.push({ record: match[1], history: group });
    if (matchedRecords.length > resultLimit) continue;
    const [key, r] = match;
    const button = add(frag, "button", "");
    button.dataset.id = key;
    const head = add(button, "span", "");
    head.className = "entryMeta";
    platformMark(add(head, "span", ""), r.platform);
    add(head, "strong", r.platform);
    add(head, "time", printDate(r.at));
    const prompt = r.turns.find((t) => t.role === "user")?.text || "未记录问题";
    const reply = r.turns.find((t) => t.role === "assistant" && t.text);
    add(button, "span", prompt).className = "entryTitle";
    const preview = add(
      button,
      "span",
      reply?.text?.slice(0, 140) || "此快照还没有回答",
    );
    preview.className = "entryPreview";
    const parts = [group.length + " 份快照"];
    if (isRunning(r)) parts.unshift("采集中");
    if (group[0][0] !== key) parts.push("命中早期快照");
    add(button, "span", parts.join(" · ")).className = "entryCount";
    button.onclick = () => {
      returnButton = key;
      openRecord(key);
    };
  }
  results.replaceChildren(frag);
  const count = matchedRecords.length;
  if (!count) closePreview();
  $("exportHint").hidden = !count;
  $("exportHint").textContent =
    (query ? "每条对话取最新命中快照" : "每条对话取最新快照") +
    "，含问答、引用与链接、搜索记录。";
  $("exportDetails").title =
    "导出" + (filtered ? "筛选到的" : "全部") + count + " 条对话";
  updateExportButtons();
  $("matches").textContent =
    archiveError ||
    (!archiveLoaded
      ? "正在读取本地对话…"
      : count
        ? "共 " +
          count +
          " 条对话 · " +
          (filtered ? "已筛选" : "按最近采集排序")
        : "");
  $("showMore").hidden = count <= resultLimit;
  $("empty").hidden = !!count || !archiveLoaded;
  $("emptyTitle").textContent = filtered ? "没有匹配的对话" : "暂无本地对话";
  $("emptyText").textContent = filtered
    ? "可更换关键词、平台或批次。"
    : "开始采集后，回答和来源会保存在这里。";
  $("emptyAction").textContent = filtered ? "清除筛选" : "去采集";
  $("emptyAction").onclick = () => {
    if (!filtered) return view("collect");
    $("search").value = $("platformFilter").value = $("batchFilter").value = "";
    updateBatchFilter();
    filterResults();
  };
}
function filterResults() {
  closePreview();
  finderY = 0;
  resultLimit = 40;
  drawResults();
}
$("search").oninput = $("platformFilter").onchange = filterResults;
$("batchFilter").onchange = filterResults;
$("showMore").onclick = () => {
  resultLimit += 40;
  drawResults();
};
function displayArchive() {
  items = Array.from(archive).sort((a, b) => b[1].at - a[1].at);
  const bySession = new Map();
  const options = document.createDocumentFragment();
  for (const [id, r] of items) {
    const key = JSON.stringify([
      r.platform,
      r.taskId ? "job" : "session",
      r.taskId || (r.session ? [r.session, r.page] : id),
    ]);
    if (!bySession.has(key)) bySession.set(key, []);
    bySession.get(key).push([id, r]);
    const prompt =
      r.turns.find((t) => t.role === "user")?.text || r.turns[0]?.text || "";
    options.append(
      new Option(
        r.platform + " · " + printDate(r.at) + " " + prompt.slice(0, 30),
        id,
      ),
    );
  }
  groups = Array.from(bySession.values());
  updateBatchFilter();
  matchedRecords = [];
  $("savedCount").textContent = groups.length;
  $("download").disabled = !items.length;
  updateAnswerLinks();
  const stay = archive.has(pinned) && pinned === list.value;
  list.replaceChildren(options);
  $("timeline").hidden = !items.length;
  $("timeline").querySelector("summary").textContent =
    "全部快照 · " + items.length + " 份";
  list.selectedIndex = -1;
  if (archive.has(pinned)) list.value = pinned;
  syncLatest();
  if (currentView === "finder") drawResults();
  if (currentView === "reader") {
    if (!archive.has(pinned)) view("finder");
    else if (stay) refreshVersions();
    else render();
  }
  updateExportButtons();
}
// Local records may be read in parallel with writes from a running batch.
// Changes observed after getKeys take priority over a stale startup read.
const changedWhileLoading = new Set();
function indexRecord(id, r) {
  if (!r) {
    archive.delete(id);
    return;
  }
  if (
    !Array.isArray(r.turns) ||
    r.turns.some((t) => !t || typeof t !== "object") ||
    (r.evidence != null && !Array.isArray(r.evidence)) ||
    !r.platform ||
    !cleanEvidenceUrl(r.page) ||
    !Number.isFinite(r.at)
  ) {
    archiveError = "部分旧快照格式不可用，已保留原记录。";
    return;
  }
  for (const t of r.turns) {
    if (!Array.isArray(t.links)) t.links = [];
    if (t.search && typeof t.search !== "object") delete t.search;
    if (t.search) {
      for (const key of ["queries", "summaries", "results"])
        if (!Array.isArray(t.search[key])) t.search[key] = [];
    }
  }
  if (r.evidence)
    r.evidence = r.evidence.filter((e) => e && typeof e === "object");
  for (const e of r.evidence || []) {
    for (const key of ["queries", "summaries", "urls", "results"])
      if (!Array.isArray(e[key])) e[key] = [];
  }
  archive.set(id, r);
}
async function readArchive() {
  const keys = (await chrome.storage.local.getKeys()).filter((k) =>
    k.startsWith("capture:"),
  );
  for (let i = 0; i < keys.length; i += 50) {
    const records = await chrome.storage.local.get(keys.slice(i, i + 50));
    for (const [key, r] of Object.entries(records)) {
      if (!changedWhileLoading.has(key)) indexRecord(key, r);
    }
  }
  changedWhileLoading.clear();
  archiveLoaded = true;
  displayArchive();
  if (requestedRecord) {
    if (archive.has(requestedRecord)) openRecord(requestedRecord);
    else {
      view("finder");
      toast("该快照已不存在");
    }
  }
}
list.onchange = () => openRecord(list.value);
$("versions").onchange = () => openRecord($("versions").value);
$("remove").onclick = async () => {
  const key = list.value;
  const r = archive.get(key);
  if (
    !r ||
    !confirm(
      "永久删除 " +
        r.platform +
        " 于 " +
        printDate(r.at) +
        " 保存的这一份快照？其他快照会保留。",
    )
  )
    return;
  try {
    await chrome.storage.local.remove(key);
    toast("已删除这份快照");
  } catch (error) {
    toast("删除失败 · " + error.message);
  }
};
function downloadFile(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  try {
    a.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
}
function updateExportButtons() {
  const reread = $("reread");
  const latestBatch =
    $("batchFilter").value ||
    groups.find((g) => g[0][1].batchId)?.[0][1].batchId;
  const targets = matchedRecords.filter(
    ({ record: r }) =>
      latestBatch &&
      r.batchId === latestBatch &&
      r.taskId &&
      domestic.includes(r.platform) &&
      r.turns.length === 2 &&
      r.turns[1]?.text,
  );
  reread.hidden = !targets.length;
  reread.disabled = !!(pending || queue?.items?.length || !archiveLoaded);
  reread.textContent =
    ($("batchFilter").value ? "重读所选批次原页" : "重读最近批次原页") +
    " · " +
    targets.length +
    " 条";
  reread.onclick = () => {
    const keys = targets.map(
      ({ record, history }) => history.find(([, r]) => r === record)?.[0],
    );
    const names = [
      ...new Set(targets.map(({ record }) => record.platform)),
    ].join("、");
    if (
      !confirm(
        "从 " +
          names +
          " 重读 " +
          printDate(targets[0].record.batchAt) +
          " 批次中匹配的 " +
          keys.length +
          " 条原对话？仅打开原页并保存新快照，不重新提问。",
      )
    )
      return;
    view("collect");
    command("reread", { keys });
  };
  $("previewDetails").disabled = $("exportDetails").disabled =
    exporting || !archiveLoaded || !matchedRecords.length;
  $("exportBatch").disabled =
    exporting || !archiveLoaded || !batchRecords.length;
  $("exportOne").disabled = exporting || !archiveLoaded;
}
// Pin the same records and status for both formats, including every match
// beyond the first page. Updates arriving later cannot change a sheet in use.
function detailSheets(selection) {
  const active = new Map(queue?.items?.map((t) => [t.id, t]));
  const records = selection.map(({ record, history }) => ({
    record: recordWithEvidence(record, history),
    status:
      !record.taskId || !active.has(record.taskId)
        ? ""
        : active.get(record.taskId).failure
          ? "待核实"
          : queue.running
            ? "采集中"
            : "已暂停",
  }));
  return collectorDetails(records);
}
function tsvRow(row) {
  return row
    .map((cell) => {
      const text = String(cell ?? "");
      return /["\t\n\r]/.test(text)
        ? '"' + text.replaceAll('"', '""') + '"'
        : text;
    })
    .join("\t");
}
const preview = $("detailPreview");
const previewText = $("previewText");
function closePreview() {
  if (preview.hidden) return;
  preview.hidden = true;
  $("previewDetails").setAttribute("aria-expanded", "false");
  $("previewSheets").replaceChildren();
  previewText.value = "";
}
function showPreviewSheet(sheet, button) {
  try {
    previewText.value = [tsvRow(sheet.headers), ...sheet.rows.map(tsvRow)].join(
      "\n",
    );
  } catch (error) {
    closePreview();
    toast("预览失败 · " + error.message);
    return;
  }
  for (const item of $("previewSheets").children)
    item.setAttribute("aria-pressed", String(item === button));
  previewText.setAttribute("aria-label", sheet.name + " TSV");
  previewText.setSelectionRange(0, 0);
  previewText.scrollTo(0, 0);
  $("previewInfo").textContent = sheet.rows.length + " 行 · TSV · 横向滚动";
}
$("previewDetails").onclick = () => {
  if (!preview.hidden) return closePreview();
  try {
    const sheets = detailSheets(matchedRecords);
    $("previewCaption").textContent =
      matchedRecords.length + " 条对话 · " + formatTime(Date.now()) + " 快照";
    preview.hidden = false;
    $("previewDetails").setAttribute("aria-expanded", "true");
    for (const sheet of sheets) {
      const button = add($("previewSheets"), "button", sheet.name);
      button.onclick = () => showPreviewSheet(sheet, button);
    }
    showPreviewSheet(sheets[0], $("previewSheets").firstElementChild);
    preview.scrollIntoView({ block: "nearest" });
  } catch (error) {
    closePreview();
    toast("预览失败 · " + error.message);
  }
};
$("closePreview").onclick = () => {
  closePreview();
  $("previewDetails").focus();
};
preview.onkeydown = (e) => {
  if (e.key === "Escape") $("closePreview").click();
};
$("copyPreview").onclick = async () => {
  previewText.focus({ preventScroll: true });
  previewText.select();
  try {
    await navigator.clipboard.writeText(previewText.value);
    toast("已复制当前表，含表头");
  } catch {
    toast("已全选，请按 ⌘C 或 Ctrl+C 复制");
  }
};
async function exportDetails(button, selection, scope) {
  if (exporting || !selection.length) return;
  exporting = true;
  updateExportButtons();
  button.setAttribute("aria-busy", "true");
  try {
    const workbook = await collectorWorkbook(detailSheets(selection));
    downloadFile(workbook, "采集明细-" + scope + "-" + Date.now() + ".xlsx");
    toast("已发起下载 · " + selection.length + " 条对话");
  } catch (error) {
    toast("明细导出失败 · " + error.message);
  } finally {
    exporting = false;
    button.removeAttribute("aria-busy");
    updateExportButtons();
  }
}
$("exportDetails").onclick = () =>
  exportDetails(
    $("exportDetails"),
    matchedRecords,
    $("search").value.trim() ||
      $("platformFilter").value ||
      $("batchFilter").value
      ? "筛选"
      : "全部",
  );
$("exportBatch").onclick = () =>
  exportDetails($("exportBatch"), batchRecords, "本批");
$("exportOne").onclick = () => {
  const record = archive.get(list.value);
  if (record)
    exportDetails($("exportOne"), [{ record, history: items }], "当前快照");
};
$("download").onclick = () => {
  downloadFile(
    new Blob(
      [
        JSON.stringify(
          items.map((x) => recordWithEvidence(x[1], [x])),
          null,
          2,
        ),
      ],
      { type: "application/json" },
    ),
    "conversations.json",
  );
};
chrome.storage.local.onChanged.addListener((changes) => {
  let changed = false;
  for (const [key, change] of Object.entries(changes)) {
    if (!key.startsWith("capture:")) continue;
    if (change.newValue === undefined) closePreview();
    changed = true;
    if (!archiveLoaded) changedWhileLoading.add(key);
    indexRecord(key, change.newValue);
  }
  if (changed) displayArchive();
  if (changes.schedule) displaySchedule(storedSchedule(changes.schedule.newValue));
});
readArchive().catch((error) => {
  archiveLoaded = true;
  archiveError = "快照读取失败 · " + error.message;
  displayArchive();
  notice(archiveError);
});
const commandText = {
  batch: "正在创建批次，等待后台确认",
  resume: "正在恢复队列",
  pause: "正在暂停后续调度",
  cancel: "正在取消，等待后台确认",
  reread: "正在登记只读任务",
  skip: "正在移除首项",
  clear: "正在清空队列",
};
async function command(op, data) {
  const version = ++requestId;
  pending = op;
  notice();
  renderQueue();
  try {
    const reply = await request(op, data);
    if (version !== requestId) return;
    if (reply !== true) notice(String(reply));
    else uncertain = false;
  } catch (error) {
    if (version !== requestId) return;
    uncertain = true;
    notice(error.message);
  } finally {
    if (version === requestId) {
      pending = "";
      await showQueue();
    }
  }
}
function formatTime(at) {
  return new Date(at).toLocaleTimeString("zh-CN", { hour12: false });
}
function countdown() {
  const el = $("countdown");
  if (!cooldown) {
    el.textContent = "";
    return;
  }
  const remaining = Math.ceil((cooldown - Date.now()) / 1000);
  el.textContent =
    remaining > 0 ? "提问间隔还剩 " + remaining + " 秒" : "间隔已到，等待调度";
}
setInterval(countdown, 1000);

function nextDue(tasks, blocked) {
  const parallel = currentConfig.mode === "parallel";
  const active = tasks.filter(
    (t) => !blocked.has(t.platform) && (t.phase || t.frozenAt),
  );
  if (active.length >= (parallel ? currentConfig.limit : 1)) return 0;
  const busy = new Set(active.map((t) => t.platform));
  const eligible = tasks.filter(
    (t) => !busy.has(t.platform) && !blocked.has(t.platform),
  );
  if (!eligible.length) return 0;
  if (!parallel) return queue.next || 0;
  return Math.min(
    ...eligible.map(
      (t) =>
        (queue.byPlatform?.[t.platform] || 0) + currentConfig.interval * 1000,
    ),
  );
}
function taskStatus(task, blocked) {
  if (task.failure) {
    if (task.recheckPage) return "原页重读已暂停 · " + task.failure;
    const submitted = task.receivedAt
      ? "平台已回显问题"
      : task.authorizedAt || task.phase
        ? "提交结果待核实"
        : "未提交";
    if (!task.phase && task.failure.startsWith("未点击发送"))
      return task.failure;
    return submitted + " · " + task.failure;
  }
  if (blocked.has(task.platform)) return "同平台任务暂停";
  if (task.frozenAt) return "任务页被冻结，请激活任务页恢复";
  if (task.phase === "waiting") {
    if (task.stage && task.receivedAt) return task.stage;
    if (task.receivedAt) return "平台已回显问题，等待回答";
    if (task.stage && /只读恢复|后台未回显|独立窗口/.test(task.stage))
      return task.stage;
    return "等待回答 · 正在核验平台是否收到问题";
  }
  if (task.phase === "sending" && task.authorizedAt) return "正在核实提交结果";
  return task.stage || (task.phase === "sending" ? "正在准备发送" : "待发送");
}
async function inspect(tab) {
  try {
    const info = await chrome.tabs.update(tab, { active: true });
    await chrome.windows.update(info.windowId, { focused: true });
    notice();
  } catch (error) {
    notice("无法打开任务页 · " + error.message);
  }
}

let visibleLimit = 50;
function renderQueue() {
  const q = queue || {};
  const tasks = q.items || [];
  const active = tasks.length > 0;
  const failed = tasks.filter((t) => t.failure);
  const blocked = new Set(failed.map((t) => t.platform));
  const ready =
    tasks.find((t) => !blocked.has(t.platform) && (t.phase || t.stage)) ||
    tasks.find((t) => !blocked.has(t.platform));
  const issue = !!(q.error || failed.length);
  const starting = pending === "batch" && !active;
  const cancelling = ["cancel", "clear"].includes(pending);
  const busy = active || starting || uncertain;
  const progress = q.completed || 0;
  const total = q.total || tasks.length;
  const live = $("liveStatus");
  $("runBar").hidden = !busy && !total && !issue && !q.cancelled && !pending;
  live.dataset.busy = String(busy);
  live.dataset.tone =
    issue && !starting ? "issue" : q.running || pending ? "running" : "";
  $("headline").textContent = starting
    ? "正在启动"
    : cancelling
      ? "正在取消"
      : active
        ? q.running
          ? issue
            ? "部分暂停"
            : "正在采集"
          : issue
            ? "需要处理"
            : "已暂停"
        : q.cancelled
          ? "批次已取消"
          : total && progress === total
            ? "采集完成"
            : "批量采集";
  $("pause").hidden = !active || !q.running;
  $("resume").hidden = !active || q.running;
  $("cancel").hidden = !busy;
  $("cancel").disabled = cancelling;
  $("cancel").textContent = cancelling ? "取消中…" : "取消批次";
  $("pause").disabled =
    !!pending && pending !== "batch" && pending !== "resume";
  $("resume").disabled = !!pending;
  $("skip").disabled = !active || !!q.running || !!pending;
  $("clear").disabled = !active || !!pending;
  $("batch").disabled = busy || !!pending;
  $("batch").textContent = starting
    ? "正在启动…"
    : active
      ? "已有未结束的批次"
      : uncertain
        ? "当前批次待核实，请先取消"
        : "开始批量采集";
  $("draftHint").textContent = active ? "修改问题和平台只影响下个批次。" : "";
  $("draftHint").hidden = !active;
  $("counts").textContent =
    total && !starting
      ? "已完成 " + progress + " / " + total + " · 剩余 " + tasks.length
      : "";
  $("progress").hidden = !active;
  $("progress").max = total || 1;
  $("progress").value = progress;
  cooldown = q.running && !pending ? nextDue(tasks, blocked) : 0;
  if (cooldown <= Date.now()) cooldown = 0;
  countdown();
  let text = "";
  if (pending && !(pending === "batch" && active)) text = commandText[pending];
  else if (!active && q.cancelled)
    text = "已停止后续任务，已提交的问题无法撤回。未完成的页面可能留有草稿。";
  else if (failed.length)
    text = failed[0].platform + " · " + taskStatus(failed[0], blocked);
  else if (q.error) text = q.error;
  else if (ready) text = ready.platform + " · " + taskStatus(ready, blocked);
  if (!active && !q.cancelled && total && progress === total)
    text = q.historyWarning
      ? q.historyWarning + "。请查看运行记录。"
      : "回答已保存到本地，可在下方按平台查看。";
  $("statusText").textContent = (q.retired || "") + text;
  $("queue").hidden = !active && !q.events?.length && !total;
  $("lastUpdate").textContent = q.updatedAt
    ? "更新于 " + formatTime(q.updatedAt)
    : "";
  $("taskTools").hidden = $("cancelHint").hidden = !active;
  const first = tasks[0];
  $("inspect").disabled = first?.tab == null;
  $("inspect").onclick = () => inspect(first.tab);

  const row = $("tasks");
  const lastScroll = row.scrollTop;
  row.replaceChildren();
  // Render in batches so progress events never lock the cancellation button
  // behind thousands of pending DOM nodes.
  const visible = tasks.slice(0, visibleLimit);
  for (const task of tasks.slice(visibleLimit))
    if (task.phase || task.failure || task.tab != null) visible.unshift(task);
  for (const task of visible) {
    const container = add(row, "div", "");
    const title = add(container, "div", "");
    title.className = "row";
    add(title, "strong", task.platform);
    if (task !== first && task.tab != null) {
      const open = add(title, "button", "查看任务页");
      open.onclick = () => inspect(task.tab);
    }
    const stage = add(container, "div", taskStatus(task, blocked));
    stage.className = task.failure ? "step issue" : "step";
    add(container, "p", task.prompt);
  }
  if (visible.length < tasks.length) {
    const more = add(
      row,
      "button",
      "显示更多（另有 " + (tasks.length - visible.length) + " 项）",
    );
    more.onclick = () => {
      visibleLimit += 50;
      renderQueue();
    };
  }
  row.scrollTop = lastScroll;
  const events = q.events || [];
  $("log").hidden = !events.length;
  $("events").replaceChildren();
  for (const event of [...events].reverse()) {
    add(
      $("events"),
      "li",
      [formatTime(event.at), event.platform, event.stage]
        .filter(Boolean)
        .join(" · "),
    );
  }
  syncLatest();
}

async function showQueue() {
  const revision = ++queueRevision;
  try {
    const result = await chrome.storage.session.get("queue");
    if (revision !== queueRevision) return;
    queue = result.queue;
    updateAnswerLinks();
    renderQueue();
  } catch (error) {
    uncertain = true;
    renderQueue();
    notice("读取任务失败 · " + error.message);
  }
}

for (const op of ["resume", "pause", "cancel", "skip", "clear"]) {
  $(op).onclick = () => {
    if (op === "clear" && !confirm("清空所有任务？已提交的问题不会撤回。"))
      return;
    if (op === "resume") {
      const next = queue?.items.find(
        (t) => !t.recheckPage && !t.phase && !t.authorizedAt && !t.receivedAt,
      );
      const message = next
        ? "继续队列后将自动提问。首个未发送的问题如下。\n\n" +
          next.platform +
          " · " +
          next.prompt +
          "\n\n确认继续剩余 " +
          queue.items.length +
          " 项任务？"
        : "继续核实已有任务和读取回答？";
      if (!confirm(message)) return;
    }
    command(op);
  };
}
chrome.storage.session.onChanged.addListener((changes) => {
  if (!changes.queue) return;
  ++queueRevision;
  queue = changes.queue.newValue;
  updateAnswerLinks();
  if (queue?.cancelled) uncertain = false;
  renderQueue();
});
const restoredQueue = request("restore")
  .then(showQueue)
  .catch((error) => notice("恢复队列失败 · " + error.message));
showQueue();

function openRecord(key) {
  if (!archive.has(key)) {
    toast("该快照暂不可用");
    return;
  }
  pinned = list.value = key;
  render();
  view("reader");
  if (!requestedRecord) $("back").focus({ preventScroll: true });
}
function syncLatest() {
  batchRecords = queue?.batchId
    ? groups
        .filter((group) => group[0][1].batchId === queue.batchId)
        .map((history) => ({ record: history[0][1], history }))
        .sort((a, b) => a.record.batchOrder - b.record.batchOrder)
    : [];
  $("exportBatch").hidden = !batchRecords.length;
  $("batchCount").textContent = "· " + batchRecords.length;
  updateExportButtons();
  const target =
    queue?.lastCompletedId &&
    items.find(
      ([, r]) =>
        r.taskId === queue.lastCompletedId &&
        r.turns.some((t) => t.role === "assistant" && t.text),
    );
  $("latest").hidden = !target;
  if (!target) return;
  $("latest").onclick = () => openRecord(target[0]);
}
$("diagnostics").onclick = () => {
  const data = {
    version: chrome.runtime.getManifest().version,
    createdAt: queue.createdAt,
    total: queue.total,
    completed: queue.completed,
    running: queue.running,
    cancelled: queue.cancelled,
    events: queue.events.map(({ at, platform, stage }) => ({
      at,
      platform,
      stage: String(stage)
        .replace(/(?:https?|chrome-extension):\/\/\S+/gi, "[地址已隐藏]")
        .replace(/[\w.+-]+@[\w.-]+/g, "[邮箱已隐藏]"),
    })),
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "collector-diagnostics-" + Date.now() + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
};
// Reconstruct Markdown from the captured semantic tree, never from page HTML.
function markdown(node, links) {
  if (typeof node === "string") return node.replace(/[\\`*_\[\]<>|]/g, "\\$&");
  if (!node) return "";
  const { children, tag, ref } = node;
  const raw = (n) => (typeof n === "string" ? n : n.children.map(raw).join(""));
  const body = children.map((c) => markdown(c, links)).join("");
  if (links[ref]) return body + " [" + (ref + 1) + "]";
  if (tag === "pre") {
    const code = raw(node);
    const fence = "`".repeat(
      Math.max(3, ...Array.from(code.matchAll(/`+/g), (m) => m[0].length + 1)),
    );
    return "\n" + fence + "\n" + code + "\n" + fence + "\n";
  }
  if (tag === "code") {
    const code = raw(node);
    const fence = "`".repeat(
      Math.max(1, ...Array.from(code.matchAll(/`+/g), (m) => m[0].length + 1)),
    );
    return fence + " " + code + " " + fence;
  }
  if (tag === "strong" || tag === "b") return "**" + body + "**";
  if (tag === "em" || tag === "i") return "*" + body + "*";
  if (tag === "blockquote")
    return "\n> " + body.trim().replaceAll("\n", "\n> ") + "\n";
  if (tag === "ol" || tag === "ul")
    return (
      "\n" +
      children
        .filter((c) => c.tag === "li")
        .map(
          (c, i) =>
            (tag === "ol" ? i + 1 + ". " : "- ") + markdown(c, links).trim(),
        )
        .join("\n") +
      "\n"
    );
  if (tag === "table") {
    const rows = children
      .flatMap((c) => (c.tag === "tr" ? [c] : c.children || []))
      .filter((c) => c.tag === "tr");
    const cells = rows.map((row) =>
      row.children
        .filter((c) => ["th", "td"].includes(c.tag))
        .map((c) => markdown(c, links).trim().replaceAll("\n", " ")),
    );
    if (!cells.length) return body;
    cells.splice(
      1,
      0,
      cells[0].map(() => "---"),
    );
    return (
      "\n" + cells.map((row) => "| " + row.join(" | ") + " |").join("\n") + "\n"
    );
  }
  if (/^h[1-6]$/.test(tag))
    return "\n" + "#".repeat(Number(tag[1])) + " " + body + "\n";
  if (tag === "br") return "  \n";
  if (tag === "hr") return "\n---\n";
  return body + (tag === "p" ? "\n\n" : tag === "div" ? "\n" : "");
}
// Trim excess block separators, but keep all blank lines in code fences.
function compactMarkdown(text) {
  const out = [];
  let fence = "";
  for (const line of text.split("\n")) {
    const marker = line.match(/^(`{3,})\s*$/)?.[1];
    if (marker && (!fence || marker === fence)) fence = fence ? "" : marker;
    if (!fence && !line.trim() && !out.at(-1)?.trim()) continue;
    out.push(line);
  }
  return out.join("\n").trimEnd() + "\n";
}
function evidenceLines(e) {
  return [
    ...e.queries.map((q) => "搜索 · " + markdown(q, [])),
    ...e.summaries.map((s) => searchNoteType(s) + " · " + markdown(s, [])),
    ...e.results.map(
      (r) =>
        "搜索结果 · " +
        markdown(resultLabel(r), []) +
        " " +
        r.url +
        (r.snippet ? "\n\n" + markdown(r.snippet, []) : ""),
    ),
    ...(e.urls || []).map((u) => "候选链接 · " + u),
  ];
}
$("markdown").onclick = () => {
  const record = selectedRecord();
  if (!record) return;
  const lines = [
    "# " + record.platform,
    record.page,
    new Date(record.at).toISOString(),
  ];
  for (const t of record.turns) {
    lines.push(
      "## " + (t.role === "user" ? "提问" : "回答"),
      t.tree ? markdown(t.tree, t.links) : t.text,
    );
    if (t.missingSources > 0)
      lines.push(
        "来源未收全 · " +
          t.missingSources +
          " 项引用未能匹配，请在原对话中核对。",
      );
    t.links.forEach((l, i) =>
      lines.push(
        "[" +
          (i + 1) +
          "] " +
          (l.citation ? "引用" : l.kind === "result" ? "搜索结果" : "链接") +
          " " +
          markdown(linkLabel(l), []) +
          " " +
          l.url,
        ...sourceNotes(l).map((s) => markdown(s, [])),
      ),
    );
    if (t.search) {
      lines.push(
        "### " +
          (t.search.kind || "搜索结果") +
          " · " +
          searchCoverage(t.search).text,
      );
      if (!t.search.queries.length)
        lines.push("本轮列表未记录搜索词，可另查对话流中的搜索记录。");
      lines.push(...evidenceLines(t.search));
    }
  }
  if (record.evidence.length)
    lines.push("## 截至此快照的搜索记录（未绑定到回答）");
  for (const e of record.evidence)
    lines.push(new Date(e.at).toISOString(), ...evidenceLines(e));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([compactMarkdown(lines.join("\n\n"))], { type: "text/markdown" }),
  );
  a.download = "conversation-" + record.at + ".md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};

const form = $("schedule");
const fields = form.elements;
for (const [key, [min, max]] of Object.entries(ranges)) {
  Object.assign(fields[key], {
    min,
    max,
    required: true,
    step: 1,
    title: min + " – " + max,
  });
}
function modeChanged() {
  $("delayedRow").hidden = fields.surface.value === "window";
  $("limitRow").hidden = fields.mode.value === "serial";
  if ($("limitRow").hidden) fields.limit.value = defaults.limit;
}
function displaySchedule(cfg) {
  currentConfig = cfg;
  renderQueue();

  $("current").textContent =
    (cfg.mode === "serial" ? "全局串行" : "最多 " + cfg.limit + " 个平台并行") +
    " · 提问间隔 " +
    cfg.interval +
    " 秒 · 每 " +
    cfg.check +
    " 秒检查 · " +
    cfg.timeout +
    " 分钟超时";
  if (scheduleEdited) return;
  for (const key of Object.keys(defaults)) fields[key].value = cfg[key];
  modeChanged();
}
fields.mode.onchange = modeChanged;
fields.surface.onchange = modeChanged;
form.oninput = () => {
  scheduleEdited = true;
  $("feedback").dataset.error = "false";
  $("feedback").textContent = "修改尚未保存";
};
async function saveSchedule(value) {
  if (saving) return;
  $("feedback").dataset.error = "true";
  const error = validateSchedule(value);
  if (error) {
    $("feedback").textContent = error;
    return;
  }
  saving = true;
  $("feedback").textContent = "保存中…";
  for (const control of fields) control.disabled = true;
  try {
    const result = await request("settings", { value });
    if (result !== "") throw Error(String(result));
    scheduleEdited = false;
    displaySchedule(value);
    $("feedback").dataset.error = "false";
    $("feedback").textContent = "已保存";
    if ($("notice").textContent.startsWith("调度设置有")) notice();
  } catch (error) {
    $("feedback").textContent = error.message;
  } finally {
    saving = false;
    for (const control of fields) control.disabled = false;
  }
}
form.onsubmit = (e) => {
  e.preventDefault();
  const value = {
    mode: fields.mode.value,
    surface: fields.surface.value,
    delayed: fields.delayed.value,
  };
  for (const key of Object.keys(ranges)) value[key] = fields[key].valueAsNumber;
  saveSchedule(value);
};
$("reset").onclick = () => saveSchedule(defaults);
readSchedule()
  .then(displaySchedule)
  .catch((error) => notice("读取设置失败 · " + error.message));
