// Add testConnection alongside existing fetchSource adapters.
import { createHash } from "node:crypto";

function secret(env, key) {
  if (!env[key]) throw new Error("此数据源需要在启动前设置 " + key);
  return env[key];
}

async function getJson(fetchFn, url, options = {}) {
  const res = await fetchFn(url, {
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    ...options,
  });
  if (!res.ok) throw new Error(`来源 ${new URL(url).hostname} 返回 HTTP ${res.status}`);
  return res.json();
}

function pageNumber(cursor) {
  if (!cursor) return 1;
  if (!/^[1-9]\d{0,4}$/.test(cursor)) throw new Error("无效的页码游标");
  return Number(cursor);
}

async function appstore({ query, cursor, limit, fetchFn }) {
  const match = /^([a-z]{2}):(\d{1,15})$/i.exec(query);
  if (!match) throw new Error("App Store 检索格式应为 cn:452186370");
  const [, country, id] = match;
  const docs = [];
  let i = Number(cursor || 0);
  if (!Number.isInteger(i) || i < 0 || i >= 500) throw new Error("App Store 游标无效");
  while (i < 500) {
    const page = 1 + Math.floor(i / 50);
    const offset = i % 50;
    const url = `https://itunes.apple.com/${country.toLowerCase()}/rss/customerreviews/page=${page}/id=${id}/sortby=mostrecent/json`;
    const json = await getJson(fetchFn, url);
    if (!json.feed) throw new Error("App Store 返回了未知格式");
    const entries = json.feed.entry || [];
    for (const row of entries.slice(offset)) {
      i++;
      if (!row.id?.label || !row.content?.label) continue;
      const review = row.id.label;
      docs.push({
        doc_type: "review",
        native_id: review,
        thread_root_id: id,
        source_url: url + "#review-" + review,
        source_scope: "feed",
        app_id: id,
        title: row.title?.label,
        body: row.content.label,
        author: row.author?.name?.label,
        published_at: row.updated?.label,
        metrics: {
          rating: Number(row["im:rating"]?.label) || null,
          votes: Number(row["im:voteCount"]?.label) || 0,
        },
        raw_payload: row,
      });
      if (docs.length === limit) break;
    }
    if (i >= 500 || (entries.length < 50 && i % 50 === entries.length)) return { docs, nextCursor: null };
    if (docs.length >= limit) return { docs, nextCursor: String(i) };
    if (entries.length !== 50) break;
  }
  return { docs, nextCursor: null };
}

async function github({ query, cursor, limit, fetchFn }) {
  const page = pageNumber(cursor);
  const params = new URLSearchParams({
    q: query + " is:issue",
    per_page: String(limit),
    page: String(page),
    sort: "updated",
    order: "desc",
  });
  const result = await getJson(fetchFn, "https://api.github.com/search/issues?" + params);
  const docs = result.items.map((row) => ({
    doc_type: "issue",
    native_id: String(row.id),
    title: row.title,
    body: row.body || "",
    author: row.user?.login,
    published_at: row.created_at,
    metrics: { upvotes: row.reactions?.["+1"], replies: row.comments },
    source_url: row.html_url,
    raw_payload: row,
  }));
  return {
    docs,
    nextCursor: page * limit < Math.min(result.total_count, 1000) ? String(page + 1) : null,
  };
}

function redditDoc(row) {
  const r = row.data;
  return {
    doc_type: row.kind === "t1" ? "comment" : "post",
    native_id: r.name,
    title: r.title,
    body: r.body || r.selftext || "",
    author: r.author,
    parent_native_id: r.parent_id || null,
    thread_root_id: r.link_id || r.name,
    source_url: "https://www.reddit.com" + r.permalink,
    published_at: new Date(r.created_utc * 1000).toISOString(),
    metrics: { upvotes: r.ups, replies: r.num_comments },
    raw_payload: row,
  };
}

async function reddit({ query, cursor, limit, fetchFn, env }) {
  const headers = {
    Authorization: "Bearer " + secret(env, "REDDIT_ACCESS_TOKEN"),
    "User-Agent": "BrandCiteLab-local/1.0",
  };
  const post = query.match(/^post:(?:t3_)?([a-z0-9]+)$/i)?.[1];
  if (query.startsWith("post:") && !post) throw new Error("请在 post: 之后填写 Reddit 主题 ID");
  if (post) {
    const result = await getJson(
      fetchFn,
      "https://oauth.reddit.com/comments/" + post + "?limit=100&sort=top&depth=4&raw_json=1",
      { headers },
    );
    const docs = [redditDoc(result[0].data.children[0])];
    function visit(list) {
      for (const row of list.data.children) {
        if (row.kind !== "t1") continue;
        docs.push(redditDoc(row));
        if (row.data.replies?.data?.children) visit(row.data.replies);
      }
    }
    visit(result[1]);
    const offset = Number(cursor || 0);
    if (!Number.isInteger(offset) || offset < 0) throw new Error("Reddit 主题游标无效");
    return {
      docs: docs.slice(offset, offset + limit),
      nextCursor: offset + limit < docs.length ? String(offset + limit) : null,
    };
  }
  const params = new URLSearchParams({ q: query, limit: String(limit), sort: "new", raw_json: "1" });
  if (cursor) params.set("after", cursor);
  const result = await getJson(fetchFn, "https://oauth.reddit.com/search?" + params, { headers });
  return { docs: result.data.children.map(redditDoc), nextCursor: result.data.after || null };
}

async function youtube({ query, cursor, limit, fetchFn, env }) {
  const video = query.match(/^video:([A-Za-z0-9_-]{11})$/)?.[1];
  if (query.startsWith("video:") && !video) throw new Error("请在 video: 之后填写 11 位视频 ID");
  const params = new URLSearchParams(
    video ? { videoId: video, textFormat: "plainText", order: "time" } : { q: query, type: "video", order: "date" },
  );
  params.set("part", "snippet");
  params.set("maxResults", String(limit));
  if (cursor) params.set("pageToken", cursor);
  const result = await getJson(
    fetchFn,
    "https://www.googleapis.com/youtube/v3/" + (video ? "commentThreads" : "search") + "?" + params,
    { headers: { "X-Goog-Api-Key": secret(env, "YOUTUBE_API_KEY") } },
  );
  const docs = result.items.map((row) => {
    const item = video ? row.snippet.topLevelComment : row;
    const s = item.snippet;
    const id = video ? item.id : item.id.videoId;
    return {
      doc_type: video ? "comment" : "video",
      native_id: id,
      title: s.title || "",
      body: video ? s.textDisplay : s.description,
      source_url: "https://www.youtube.com/watch?v=" + (video ? video + "&lc=" + id : id),
      parent_native_id: video || null,
      thread_root_id: video || id,
      author: s.authorDisplayName || s.channelTitle,
      published_at: s.publishedAt,
      metrics: video ? { upvotes: s.likeCount, replies: row.snippet.totalReplyCount } : {},
      raw_payload: row,
    };
  });
  return { docs, nextCursor: result.nextPageToken || null };
}

async function google_paa({ query, cursor, limit, fetchFn, env, organic = false }) {
  const page = pageNumber(cursor);
  const result = await getJson(fetchFn, "https://google.serper.dev/search", {
    method: "POST",
    headers: { "X-API-KEY": secret(env, "SERPER_API_KEY"), "Content-Type": "application/json" },
    body: JSON.stringify({ q: query, gl: "us", hl: /\p{Script=Han}/u.test(query) ? "zh-cn" : "en", page }),
  });
  if (organic) {
    const docs = (result.organic || []).filter(r=>/^https?:\/\//i.test(r.link) && r.title).slice(0, limit).map(r=>({
      doc_type:"search_snippet",native_id:createHash("sha256").update(r.link).digest("hex"),
      title:r.title,body:r.snippet || "",source_url:r.link,raw_payload:r
    }));
    return {docs,nextCursor:docs.length && page<10 ? String(page+1) : null};
  }
  const docs = (result.peopleAlsoAsk || []).slice(0, limit).map((row) => ({
    doc_type: "paa_question",
    native_id: createHash("sha256").update(row.question).digest("hex"),
    title: row.question,
    body: row.question,
    source_url: row.link || "https://www.google.com/search?q=" + encodeURIComponent(row.question),
    raw_payload: row,
  }));
  return { docs, nextCursor: docs.length && page < 10 ? String(page + 1) : null };
}

export function validateDatasetId(value) {
  if (!/^[a-zA-Z0-9]{17}$/.test(value)) throw Error("请仅填写 17 位 Apify Dataset ID，不要粘贴密钥或链接");
}

async function apify({ query, cursor, limit, fetchFn, env }) {
  validateDatasetId(query);
  const offset = Number(cursor ?? 0);
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error("无效的数据集游标");
  const params = new URLSearchParams({ format: "json", desc: "true", offset: String(offset), limit: String(limit) });
  const rows = await getJson(fetchFn, "https://api.apify.com/v2/datasets/" + query + "/items?" + params, {
    headers: { Authorization: "Bearer " + secret(env, "APIFY_TOKEN") },
  });
  if (!Array.isArray(rows)) throw Error("Apify 返回了未知格式");
  const docs = rows.map((row) => {
    const first = (...values) => values.find((x) => typeof x === "string" && x.trim()) || "";
    const title = first(row.title, row.question);
    const body = first(row.body, row.text, row.comment, row.commentText, row.content, row.selftext, row.answer, row.snippet, row.description);
    if (!title && !body) throw Error("此数据集的文本字段未识别，请核对 Actor 输出格式");
    const link = first(row.commentUrl, row.postUrl, row.url, row.permalink, row.link, row.videoUrl);
    const source = link.startsWith("/r/") ? "https://www.reddit.com" + link : link;
    const native =
      row.commentId ?? row.id ?? row.postId ?? createHash("sha256").update(JSON.stringify([source, title, body])).digest("hex");
    return {
      native_id: query + ":" + native,
      doc_type: row.question ? "paa_question" : row.commentId || row.commentText ? "comment" : "post",
      title,
      body,
      source_url: /^https?:\/\//i.test(source) ? source : "",
      published_at: first(row.publishedAt, row.createdAt, row.date) || null,
      parent_native_id: row.parentId ? query + ":" + row.parentId : null,
      metrics: { upvotes: row.upvotes ?? row.score ?? row.likesCount },
      raw_payload: row,
    };
  });
  return { docs, nextCursor: rows.length === limit ? String(offset + limit) : null };
}

async function usaspending({query,limit,cursor,fetchFn}){
 const page=pageNumber(cursor);
 const data=await getJson(fetchFn,"https://api.usaspending.gov/api/v2/search/spending_by_award/",{
 method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
 filters:{keywords:[query],award_type_codes:["A","B","C","D"]},
 fields:["Award ID","Description","Start Date","Awarding Agency"],page,limit,sort:"Start Date",order:"desc"
 })});
 const docs=data.results.map(row=>({
 doc_type:"contract_award",native_id:row.generated_internal_id,title:row.Description || row["Award ID"],
 body:[row["Awarding Agency"],row["Award ID"],row.Description].join(" · "),
 published_at:row["Start Date"],source_url:"https://www.usaspending.gov/award/"+encodeURIComponent(row.generated_internal_id),raw_payload:row
 }));
 return {docs,nextCursor:data.page_metadata?.hasNext?String(page+1):null};
}

const SOURCES = new Map(Object.entries({ usaspending, appstore, github, reddit, youtube, google_paa, google_organic: opts=>google_paa({...opts,organic:true}), apify }));

export async function fetchSource({ source, query, limit = 20, cursor = null }, { env = process.env, fetchFn = fetch } = {}) {
  if (!SOURCES.has(source)) throw new Error("不支持的数据源");
  if (typeof query !== "string" || !query.trim() || query.length > 400) throw new Error("检索词须为 1 至 400 个字符");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error("每次采集条数范围为 1 到 50");
  const run = SOURCES.get(source);
  const { docs, nextCursor } = await run({ query: query.trim(), limit, cursor, fetchFn, env });
  return {
    docs: docs.map((d) => ({
      platform: source,
      parent_native_id: null,
      thread_root_id: null,
      metrics: {},
      published_at: null,
      search_query_context: query,
      language: /\p{Script=Han}/u.test(d.title + d.body) ? "zh" : "en",
      ...d,
    })),
    nextCursor,
  };
}

export async function testConnection({ source, env = process.env, fetchFn = fetch }) {
  const started = Date.now();
  if (!SOURCES.has(source)) throw new Error("不支持的数据源");
  if(source==="usaspending"){
    await usaspending({query:"power wheelchair",limit:1,fetchFn});
    return {ok:true,latency_ms:Date.now()-started,detail:"USAspending 公开采购 API 可用"};
  }
  if (source === "appstore") {
    await getJson(fetchFn, "https://itunes.apple.com/cn/rss/customerreviews/page=1/id=452186370/sortby=mostrecent/json");
    return { ok: true, latency_ms: Date.now() - started, detail: "App Store RSS 接口可达" };
  }
  if (source === "github") {
    await getJson(fetchFn, "https://api.github.com/rate_limit");
    return { ok: true, latency_ms: Date.now() - started, detail: "GitHub Search API 可达" };
  }
  if (source === "reddit") {
    const token = secret(env, "REDDIT_ACCESS_TOKEN");
    await getJson(fetchFn, "https://oauth.reddit.com/api/v1/me", {
      headers: { Authorization: "Bearer " + token, "User-Agent": "BrandCiteLab-local/1.0" },
    });
    return { ok: true, latency_ms: Date.now() - started, detail: "Reddit OAuth 鉴权有效" };
  }
  if (source === "youtube") {
    const key = secret(env, "YOUTUBE_API_KEY");
    await getJson(fetchFn, "https://www.googleapis.com/youtube/v3/videos?part=id&chart=mostPopular&maxResults=1", {
      headers: { "X-Goog-Api-Key": key },
    });
    return { ok: true, latency_ms: Date.now() - started, detail: "YouTube Data API v3 鉴权有效" };
  }
  if (source === "google_paa" || source === "google_organic") {
    const key = secret(env, "SERPER_API_KEY");
    await getJson(fetchFn, "https://google.serper.dev/search", {
      method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json" },
      body: JSON.stringify({ q: "portable power station", gl: "us", hl: "en" }),
    });
    return { ok: true, latency_ms: Date.now() - started, detail: "Serper 搜索接口连通正常" };
  }
  if (source === "apify") {
    const token = secret(env, "APIFY_TOKEN");
    await getJson(fetchFn, "https://api.apify.com/v2/users/me", {
      headers: { Authorization: "Bearer " + token },
    });
    return { ok: true, latency_ms: Date.now() - started, detail: "Apify Token 有效" };
  }
  return { ok: false, latency_ms: Date.now() - started, detail: "未知数据源" };
}
