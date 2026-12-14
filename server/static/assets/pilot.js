(() => {
  const byId = id => document.getElementById(id);
  const en = document.documentElement.lang === "en";
  const t = (zh, english) => en ? english : zh;
  const api = (path, opts) => BCL.api("/api/admin/pilot" + path, opts);
  const date = ts => ts ? new Date(ts * 1000).toLocaleDateString(en ? "en-GB" : "zh-CN") : "—";
  const dt = ts => new Date(ts * 1000).toLocaleString(en ? "en-GB" : "zh-CN");
  const services = {writes:t("云写入","Cloud writes"), sharing:t("新分享","New shares"),
    public_reads:t("公开报告读取","Public reports"),
    hosted:t("托管任务","Hosted jobs"),checkout:t("新购","Checkout")};
  const features = {search:t("搜索","Search"), matrix:t("题库","Questions"),review:t("归因","Review")};
  let offset = 0, query = "", version = 0;
  if (en) Object.assign(byId("lang"), {textContent:"中文", href:"?lang=zh"});

  function node(tag, label, cls) {
    const e = document.createElement(tag);
    if (label != null) e.textContent = label;
    if (cls) e.className = cls;
    return e;
  }
  function button(label, callback, cls="btn btn-sm btn-outline") {
    const b = node("button",label,cls);
    b.type = "button";
    b.onclick = async () => {
      b.disabled = true;
      try { await callback(); }
      catch (err) { BCL.toast(err.message,true); }
      finally { b.disabled = false; }
    };
    return b;
  }
  async function update(path, enabled, label) {
    if (!confirm(label + t("？","?"))) return;
    await api(path,enabled === null ? {method:"POST"} : {method:"PUT",body:JSON.stringify({enabled})});
    await load();
  }
  function table(title, headings, rows) {
    const wrap = node("div","", "scroll"), grid = node("table"), tr = node("tr");
    for (const key of headings) tr.append(node("th",key));
    grid.append(tr);
    for (const cells of rows) {
      const line = node("tr");
      for (const value of cells) line.append(node("td",value ?? "—"));
      grid.append(line);
    }
    wrap.append(rows.length ? grid : node("p",t("没有记录","No records")));
    byId("details").append(node("h3",title),wrap);
  }
  async function support(userId=0, email="", before=0) {
    const d = await api("/support?userId="+userId+"&before="+before);
    byId("subject").textContent = email || t("全站待核对","Open items");
    byId("details").replaceChildren();
    const time = t("时间","Time"), who = t("用户","User"), status = t("状态","State");
    table(t("未结任务","Open jobs"),[time,who,"ID",t("服务","Service"),status,t("点数","Points")],
      d.jobs.map(r=>[dt(r.updatedAt),r.userId,r.requestId,r.feature,r.state,r.points]));
    table(t("支付通知","Payment notifications"),[time,who,"ID",t("订单","Order"),t("事件","Event"),status,t("原因","Reason")],
      d.payments.map(r=>[dt(r.processedAt),r.userId,r.eventId,r.orderId,r.eventType,r.outcome,r.reason]));
    if (userId) {
      table(t("额度流水","Credit ledger"),[time,t("来源","Source"),t("操作","Action"),t("可用变动","Available Δ"),t("冻结变动","Held Δ"),"ID"],
        d.entries.map(r=>[dt(r.createdAt),r.kind,r.operation,r.available,r.reserved,r.reference]));
      if (d.entries.length===100) byId("details").append(button(t("更早流水","Older entries"),()=>support(userId,email,d.entries.at(-1).id)));
    }
    if (!byId("support").open) byId("support").showModal();
  }
  function workspace(r) {
    const card = node("article"), account = node("div"), buttons = node("div","","commands");
    const trace = node("div","","trace"), costs = node("div"), payments = node("div");
    const action = r.invited ? t("移出名单","Remove invite") : t("加入名单","Invite");
    account.append(node("h2",r.email),node("code","#"+r.userId+" · "+r.workspaceId),
      node("div",t("累计巡检 ","Total runs ")+r.runs+t(" · 累计报告 "," · Reports ")+r.reports),buttons);
    buttons.append(button(t("对账","Inspect"),()=>support(r.userId,r.email)),
      button(action,()=>update("/members/"+r.userId,!r.invited,action+" · "+r.email)));
    for (const [label,ts] of [[t("首次巡检","First run"),r.firstRunAt],[t("首份报告","First report"),r.firstReportAt],
      [t("同品牌复测","Retest"),r.firstRetestAt],[t("对比报告","Comparison"),r.firstComparisonAt]]) {
      trace.append(node("i",null,ts?"done":""),node("span",label),node("small",date(ts)));
    }
    costs.append(node("h3",t("托管用量与估算成本","Usage and estimated cost")));
    if (!r.usage.length) costs.append(node("small",t("尚未使用","No jobs")));
    for (const u of r.usage) {
      const price = u.costCny == null ? "—" : "¥"+u.costCny.toFixed(4);
      costs.append(node("div",features[u.feature]+" · "+u.provider+" · "+u.settled+"/"+u.jobs+" · "+price,"line"),
        node("small",u.points+t(" 点 · 待核价 "," pts · Unpriced ")+u.unpriced+" · "+u.model));
    }
    payments.append(node("h3",t("净实收","Net receipts")));
    for (const p of r.payments) payments.append(node("div",p.currency+" "+(p.netCents/100).toFixed(2)+
      t(" · 冲正 "," · Reversed ")+(p.reversedCents/100).toFixed(2),"line"));
    if (!r.payments.length) payments.append(node("small",t("无付费订单","No paid orders")));
    payments.append(node("div",t("人工赠送 ","Admin grants ")+r.adminCredits,"line"),
      node("small",t("可用 ","Available ")+r.available+t(" · 保留 "," · Retained ")+r.retained+
        t(" · 冻结 "," · Held ")+r.reserved));
    card.append(account,trace,costs,payments);
    return card;
  }
  async function load() {
    const current = ++version;
    try {
      const d = await api("?q="+encodeURIComponent(query)+"&offset="+offset);
      if (version !== current) return;
      byId("summary").textContent = (d.pilotOnly ? t("桌面仅受邀用户","Desktop by invitation") : t("桌面未限制名单","Desktop invitations off"))+
        " · "+(d.checkoutInviteOnly ? t("新购仅受邀用户","Checkout by invitation") : t("新购未限制名单","Checkout invitations off"))+
        " · "+dt(d.generatedAt);
      const controls = byId("controls");
      controls.replaceChildren();
      for (const [key,flag] of Object.entries(d.controls)) {
        const action = flag.enabled ? t("暂停","Pause") : t("恢复","Resume");
        const b = button(services[key],()=>update("/controls/"+key,!flag.enabled,action+" · "+services[key]),flag.enabled?"":"paused");
        const state = flag.enabled ? t("可用","Open") : t("已暂停","Paused");
        b.append(node("b",flag.locked?t("部署已停用","Disabled by host"):state+" · "+action));
        b.disabled = flag.locked;
        controls.append(b);
      }
      const alerts = byId("alerts"), a = d.alerts;
      alerts.replaceChildren();
      for (const [name,count] of [[t("账本差异","Ledger gaps"),a.ledger.length],
        [t("待核支付","Open payments"),a.payments.reduce((sum,row)=>sum+row.count,0)],
        [t("异常任务","Stalled jobs"),a.jobs],[t("到期未发","Grants due"),a.grants]]) {
        alerts.append(node("strong",name+" "+count,count?"alert":""));
      }
      alerts.append(button(t("查看待核项","Inspect open items"),()=>support()));
      if (a.grants) alerts.append(button(t("补发到期额度","Post due grants"),()=>update("/settle-due",null,t("补发全部到期额度","Post all due grants"))));
      if (a.ledger.length) alerts.append(node("span",t("用户 ID ","User IDs ")+a.ledger.map(r=>r.userId).join(", "),"alert"));
      byId("rows").replaceChildren(...d.workspaces.map(workspace));
      if (!d.workspaces.length) byId("rows").append(node("p",t("没有匹配的工作区","No workspaces found")));
      byId("prev").disabled = !offset;
      byId("next").disabled = !d.hasMore;
      byId("operations").hidden = false;
      byId("refresh").disabled = false;
    } catch (err) {
      byId("operations").hidden = true;
      if (err.status===401) location.assign("/login?next="+encodeURIComponent("/admin/pilot"));
      else if (err.status===403) location.assign("/app");
      else {
        byId("summary").textContent = err.message;
        byId("refresh").disabled = false;
      }
    }
  }
  byId("filter").onsubmit = e=>{ e.preventDefault(); query = byId("query").value.trim(); offset=0; load(); };
  byId("prev").onclick = ()=>{offset=Math.max(0,offset-30);load();};
  byId("next").onclick = ()=>{offset+=30;load();};
  byId("refresh").onclick = load;
  load();
})();
