// A source adjacent to a paragraph is not proof of every claim in it.
export function traceClaims({ answer, citations = [] }) {
  const claims = [];
  for (const block of answer.split(/\n\s*\n/)) {
    const ranks = [...block.matchAll(/(?:^|\n)(\d+)\s*(?=\n|$)/g)].map((m) =>
      Number(m[1]),
    );
    const links = citations.filter(
      (c) => block.includes(c.url) || ranks.includes(c.resultRank),
    );
    if (!/parts?|repair|service|warranty|dealer|保修|备件|售后/i.test(block))
      continue;
    claims.push({
      text: block.trim(),
      references: links.map((c) => ({
        url: c.url,
        via: block.includes(c.url) ? "inline_url" : "paragraph_marker",
      })),
    });
  }
  return claims;
}

export function officialFacts({ warranty, network, product }) {
  const facts = [];
  function keep(page, key, lines) {
    if (!lines.length) throw Error("缺少官网证据 " + key);
    facts.push({ key, url: page.url, at: page.at, lines });
  }
  const start = warranty.lines.findIndex((l) => l.includes("Wheelchair W3/"));
  if (start < 0) throw Error("未找到 W3 保修段落");
  keep(
    warranty,
    "W3/W1",
    warranty.lines
      .slice(start + 1, start + 4)
      .filter((l) => /^\d+ Months:/.test(l)),
  );
  keep(
    warranty,
    "scope",
    warranty.lines.filter((l) => l.includes("for personal use")),
  );
  keep(
    warranty,
    "shipping",
    warranty.lines.filter((l) => l.includes("arranging shipment")),
  );
  keep(
    network,
    "service",
    network.lines.filter((l) => /repair.*where available/i.test(l)),
  );
  const battery = product.lines.findIndex(
    (l, i) => l === "Battery" && /month Warranty/i.test(product.lines[i - 1]),
  );
  keep(
    product,
    "battery",
    battery > 0 ? product.lines.slice(battery - 1, battery + 1) : [],
  );
  return facts;
}
