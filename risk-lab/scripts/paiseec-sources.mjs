import { sourceKeys } from "../server/source-keys.mjs";
import { fetchSource } from "../mining/sources.mjs";
import fs from "node:fs";
import { parseDocument, DomUtils } from "htmlparser2";
process.umask(0o077);
const dir = ".data/paiseec/sources";
fs.mkdirSync(dir, { recursive: true });
const queries = {
  reddit: "site:reddit.com/r/wheelchairs Paiseec W3",
  youtube: "site:youtube.com/watch Paiseec W3 wheelchair review",
  awards: "POWER WHEELCHAIR",
  procurement: 'site:gov "folding" "power wheelchair" solicitation procurement',
  dealer: "site:paiseec.com Paiseec W3 dealer parts warranty",
  paa: "best folding power wheelchair warranty dealer service USA",
};
for (const [name, query] of Object.entries(queries)) {
  const file = dir + "/" + name + ".json";
  if (fs.existsSync(file)) continue;
  try {
    const { docs } = await fetchSource(
      {
        source:
          name === "awards"
            ? "usaspending"
            : name === "paa"
              ? "google_paa"
              : "google_organic",
        query,
        limit: 10,
      },
      { env: sourceKeys() },
    );
    fs.writeFileSync(
      file,
      JSON.stringify({ at: new Date(), query, docs }, null, 2),
    );
    console.log(name, docs.length);
  } catch (e) {
    console.error(name, e.message);
    process.exitCode = 1;
  }
}
for (const [name, path] of Object.entries({
  warranty: "pages/warranty-policy",
  network: "pages/authorized-dealer",
  product: "products/paiseec-3-in-1-electric-wheelchair-w3",
})) {
  const file = dir + "/" + name + ".json";
  if (fs.existsSync(file)) continue;
  try {
    const url = "https://www.paiseec.com/" + path;
    const res = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) throw Error(String(res.status));
    const root = parseDocument(await res.text());
    const main = DomUtils.findOne((el) => el.name === "main", root.children);
    if (!main) throw Error("missing main");
    const lines = DomUtils.findAll(
      (el) => ["h1", "h2", "h3", "p", "li", "tr"].includes(el.name),
      main.children,
    )
      .map((e) => DomUtils.textContent(e).replace(/\s+/g, " ").trim())
      .filter((t) => t.length > 5 && t.length < 1000);
    if (!lines.length) throw Error("empty page");
    fs.writeFileSync(
      file,
      JSON.stringify({ url, at: new Date(), lines }, null, 2),
    );
    console.log(name, lines.length);
  } catch (e) {
    console.error(name, e.message);
    process.exitCode = 1;
  }
}

// Resolve only the public ID. Never request an arbitrary URL from a snippet.
const videoFile = dir + "/videos.json";
if (fs.existsSync(dir + "/youtube.json") && !fs.existsSync(videoFile)) {
  const videos = [];
  for (const doc of JSON.parse(fs.readFileSync(dir + "/youtube.json")).docs) {
    const id = doc.source_url.match(
      /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})(?:&|$)/,
    )?.[1];
    if (!id) continue;
    const url = "https://www.youtube.com/watch?v=" + id;
    try {
      const res = await fetch(
        "https://www.youtube.com/oembed?" +
          new URLSearchParams({ url, format: "json" }),
        { signal: AbortSignal.timeout(12000), redirect: "error" },
      );
      if (!res.ok) throw Error("HTTP " + res.status);
      const { title, author_name } = await res.json();
      videos.push({
        platform: "youtube",
        doc_type: "video_metadata",
        native_id: id,
        title,
        body: author_name,
        source_url: url,
      });
    } catch (e) {
      console.warn("YouTube oEmbed", id, e.message);
    }
  }
  if (videos.length)
    fs.writeFileSync(
      videoFile,
      JSON.stringify({ at: new Date(), docs: videos }, null, 2),
    );
  console.log("YouTube metadata", videos.length);
}

if (!fs.existsSync(".data/paiseec/fda.json")) {
  const res = await fetch("https://api.fda.gov/device/510k.json?search=k_number%3AK253707&limit=1", {signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error("openFDA HTTP " + res.status);
  const data=await res.json();
  if(data.results?.[0]?.k_number !== "K253707")throw Error("openFDA 记录不匹配");
  fs.writeFileSync(".data/paiseec/fda.json",JSON.stringify(data,null,2));
}
