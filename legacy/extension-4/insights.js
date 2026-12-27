const field = id => document.getElementById(id);

function questionMatrix(category, audience, brand, competitors) {
  if (!category.trim()) return [];
  const subject = audience.trim() || '普通买家';
  const rows = [
    ['需求发现', subject + '挑选' + category + '，优先看哪些条件？'],
    ['候选推荐', '适合' + subject + '的' + category + '有哪些品牌？请说明适用条件。'],
    ['选购比较', subject + '购买' + category + '时，常见方案在费用和服务方面有什么差异？'],
    ['风险核验', '购买' + category + '前，' + subject + '应核实哪些限制和售后条款？']
  ];
  if (brand) {
    rows.push(['品牌核验', brand + '的' + category + '有哪些适用限制？请给出可核验的来源。']);
    for (const rival of competitors) rows.push(['点名对比', brand + '与' + rival + '的' + category + '分别适合什么场景？请列出依据。']);
  }
  return rows;
}

function previewMatrix() {
  const cfg = getFormConfig();
  const rows = questionMatrix(field('category').value.trim(), field('audience').value, cfg.brand, [...new Set(cfg.competitors)].filter(x => x !== cfg.brand));
  showMatrix(rows);
}

function showMatrix(rows) {
  const preview = field('matrix-preview');
  preview.replaceChildren();
  for (const [stage, prompt] of rows) {
    const label = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = true;
    check.value = prompt;
    label.append(check, ' ' + stage + ' · ' + prompt);
    preview.append(label);
  }
  field('matrix-add').disabled = !rows.length;
  field('matrix-note').textContent = rows.length ? '勾选要加入的问题，可在巡检题单中编辑。' : '先填写产品或服务类别。';
}

function interpretSnapshot(snap, platform) {
  const records = snap.records.filter(r => !platform || r.platform === platform);
  const names = [snap.brand, ...(snap.competitors || [])].filter(Boolean);
  const open = records.filter(r => !names.some(n => r.prompt.toLowerCase().includes(n.toLowerCase())));
  const misses = open.filter(r => !r.eval.mentioned);
  const gaps = misses.filter(r => r.eval.hitCompetitors.length);
  const domains = new Map();
  for (const r of gaps) {
    const hosts = new Set();
    for (const c of r.citations || []) {
      try { hosts.add(new URL(c.url).hostname.replace(/^www\./, '')); } catch {}
    }
    for (const host of hosts) domains.set(host, (domains.get(host) || 0) + 1);
  }
  return { records, open, misses, gaps, domains };
}

function appendText(parent, tag, value, cls) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  el.textContent = value;
  parent.append(el);
  return el;
}

function renderInsights() {
  const selector = field('insight-run');
  const oldId = selector.value;
  selector.replaceChildren(...historyCache.map(s => new Option(s.dateLabel + ' · ' + s.brand, s.id)));
  if (historyCache.some(s => s.id === oldId)) selector.value = oldId;
  const snap = historyCache.find(s => s.id === selector.value);
  const pane = field('insight-body');
  pane.replaceChildren();
  const filter = field('insight-platform');
  const previous = filter.value;
  filter.replaceChildren(new Option('全部平台', ''), ...(snap?.platforms || []).map(p => new Option(p, p)));
  if (snap?.platforms.includes(previous)) filter.value = previous;
  if (!snap) return appendText(pane, 'div', '完成一次巡检后，可在这里查看结构化证据和行动建议。', 'empty-tip');

  const { records, open, misses, gaps, domains } = interpretSnapshot(snap, filter.value);

  const kpiWrap = document.createElement('div');
  kpiWrap.className = 'ins-kpis';
  const kpis = [
    [String(records.length), '有效回答'],
    [open.length ? `${open.length - misses.length}/${open.length}` : '0/0', '非点名提及'],
    [String(gaps.length), '竞品占优缺口']
  ];
  for (const [val, lbl] of kpis) {
    const box = document.createElement('div');
    box.className = 'ins-kpi';
    appendText(box, 'b', val);
    appendText(box, 'span', lbl);
    kpiWrap.append(box);
  }
  pane.append(kpiWrap);

  const compSec = document.createElement('div');
  compSec.className = 'ins-section';
  appendText(compSec, 'div', '竞品占位对比（非点名问题）', 'ins-title');
  if (!open.length) {
    appendText(compSec, 'p', '建议在题单中加入不含品牌名的选购题，以对比自然推荐。', 'ins-note');
  } else {
    for (const rival of [...new Set(snap.competitors || [])]) {
      const hits = open.filter(r => r.eval.hitCompetitors.includes(rival));
      const missHits = hits.filter(r => !r.eval.mentioned).length;
      const row = document.createElement('div');
      row.className = 'bar-row';
      const head = document.createElement('div');
      head.className = 'bar-head';
      appendText(head, 'span', rival);
      appendText(head, 'span', `出现 ${hits.length}/${open.length} · 我方缺席 ${missHits} 次`);
      const track = document.createElement('div');
      track.className = 'bar-track';
      const fill = document.createElement('div');
      fill.className = 'bar-fill';
      fill.style.width = `${Math.round((hits.length / Math.max(1, open.length)) * 100)}%`;
      fill.style.background = missHits > 0 ? '#f59e0b' : '#4f46e5';
      track.append(fill);
      row.append(head, track);
      compSec.append(row);
    }
  }
  pane.append(compSec);

  const nextSec = document.createElement('div');
  nextSec.className = 'ins-section';
  appendText(nextSec, 'div', '下一步优化建议与高频引用信源', 'ins-title');
  appendText(
    nextSec,
    'p',
    gaps.length
      ? `优先复核「${gaps[0].prompt}」：对照原答里竞品满足的条件，检查自家页面是否公开说明同一条件，补充后用原题复测。`
      : misses.length
        ? '检查未提及问题是否符合产品定位，并补入销售实际收到的问法复测。'
        : open.length
          ? '当前覆盖良好，可逐条核对适用条件和售后描述，保存为复测基线。'
          : '可在「按购买阶段生成问题」中补充推荐类问题。',
    'ins-note'
  );
  if (domains.size) {
    const citeWrap = document.createElement('div');
    citeWrap.className = 'ins-cite-wrap';
    for (const [host, count] of [...domains].sort((a, b) => b[1] - a[1]).slice(0, 6)) {
      appendText(citeWrap, 'span', `${host} · ${count}次`, 'ins-cite-pill');
    }
    nextSec.append(citeWrap);
  }
  pane.append(nextSec);

  appendText(pane, 'div', '逐题证据与 AI 归因', 'ins-title');
  for (const r of records) {
    const row = document.createElement('details');
    row.className = 'ins-detail';
    const sum = document.createElement('summary');
    appendText(sum, 'span', r.platform, 'res-plat');
    appendText(
      sum,
      'span',
      r.eval.mentioned ? (r.eval.rank === 1 ? 'Top 1' : `第 ${r.eval.rank || '-'} 位`) : '未提及',
      'tag ' + (r.eval.mentioned ? (r.eval.rank === 1 ? 'tag-ok' : 'tag-warn') : 'tag-miss')
    );
    appendText(sum, 'span', r.prompt);
    row.append(sum);

    const qBubble = appendText(row, 'div', 'Q: ' + r.prompt, 'ins-note');
    qBubble.style.cssText = 'background:#eef2ff;color:#312e81;padding:6px 9px;border-radius:7px;font-weight:600;margin:8px 0 6px;';
    const ansBox = document.createElement('div');
    ansBox.className = 'ins-answer';
    const escTxt = (s) => { const sp = document.createElement('span'); sp.textContent = s || ''; return sp.innerHTML; };
    let ansHtml = escTxt(r.answer);
    const terms = [snap.brand, ...(snap.competitors || [])].filter(Boolean).sort((a, b) => b.length - a.length);
    for (const t of terms) {
      const safe = escTxt(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!safe) continue;
      const bg = t === snap.brand ? 'background:#dcfce7;color:#166534;font-weight:700;' : 'background:#fef3c7;color:#92400e;font-weight:600;';
      ansHtml = ansHtml.replace(new RegExp(safe, 'gi'), m => `<mark style="${bg}padding:0 4px;border-radius:3px;">${m}</mark>`);
    }
    ansBox.innerHTML = ansHtml;
    row.append(ansBox);

    if ((r.citations || []).length) {
      const citeWrap = document.createElement('div');
      citeWrap.className = 'ins-cite-wrap';
      for (const c of r.citations.slice(0, 8)) {
        try {
          const u = new URL(c.url);
          if (!['http:', 'https:'].includes(u.protocol)) continue;
          const host = u.hostname.replace(/^www\./, '');
          const link = appendText(citeWrap, 'a', c.title ? `${host} · ${c.title}` : host, 'ins-cite-pill');
          link.href = u.href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.title = u.href;
        } catch {}
      }
      row.append(citeWrap);
    }
    attachModelAnalysis(row, snap, r);
    pane.append(row);
  }
}

field('matrix-generate').onclick = previewMatrix;
field('matrix-add').onclick = () => {
  const prompts = new Set(getFormConfig().prompts);
  const before = prompts.size;
  field('matrix-preview').querySelectorAll('input:checked').forEach(c => prompts.add(c.value));
  field('prompts').value = [...prompts].join('\n');
  field('matrix-note').textContent = '本次新增 ' + (prompts.size - before) + ' 题，当前题单共 ' + prompts.size + ' 题。';
};
field('insight-run').onchange = renderInsights;
field('insight-platform').onchange = renderInsights;
document.querySelector('[data-tab="insights"]').addEventListener('click', renderInsights);
