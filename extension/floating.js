/**
 * BrandCiteLab 全局网页悬浮球（Shadow DOM 样式完全隔离）
 */
if (!window.__GEO_PULSE_FLOATING_V3__ && window.top === window.self) {
  window.__GEO_PULSE_FLOATING_V3__ = true;

  const host = document.createElement("div");
  host.id = "geo-pulse-floating-host";
  host.style.cssText = "position:fixed;right:0;top:52%;z-index:2147483646;user-select:none;";
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      .dock { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; padding: 6px 0 6px 8px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      .sub-btn {
        width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.14);
        background: rgba(15, 23, 42, 0.9); color: #e2e8f0; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        box-shadow: 0 4px 12px rgba(0,0,0,0.22); transition: all 0.2s ease;
        opacity: 0; transform: translateX(18px) scale(0.85); pointer-events: none;
        margin-right: 6px; font-size: 13px;
      }
      .dock:hover .sub-btn { opacity: 1; transform: translateX(0) scale(1); pointer-events: auto; }
      .sub-btn:hover { background: #2563eb; color: #fff; transform: scale(1.08); }
      .main-pill {
        position: relative; display: flex; align-items: center; gap: 6px;
        padding: 7px 10px 7px 8px; border-radius: 999px 0 0 999px;
        background: rgba(15, 23, 42, 0.92); border: 1px solid rgba(255,255,255,0.15); border-right: none;
        color: #fff; cursor: pointer; box-shadow: 0 6px 20px rgba(0,0,0,0.26);
        transition: transform 0.2s ease, background 0.2s ease;
      }
      .main-pill:hover { background: #1e293b; transform: translateX(-2px); }
      .logo-circle {
        width: 28px; height: 28px; border-radius: 7px;
        background: #2563eb;
        display: flex; align-items: center; justify-content: center;
        font-weight: 800; font-size: 13px; color: #fff; flex-shrink: 0;
      }
      .progress-txt { font-size: 11px; font-weight: 600; color: #a5b4fc; display: none; white-space: nowrap; }
      .running .progress-txt { display: inline; }
      .dot {
        position: absolute; top: 4px; left: 4px; width: 8px; height: 8px; border-radius: 50%;
        background: #22c55e; display: none; box-shadow: 0 0 0 2px #0f172a;
      }
      .running .dot { display: block; animation: pulse 1.3s infinite; }
      @keyframes pulse { 0%,100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.35); opacity: 0.55; } }
      .close-x {
        position: absolute; left: -8px; bottom: -6px; width: 16px; height: 16px;
        border-radius: 50%; background: #475569; color: #fff; border: none;
        font-size: 10px; line-height: 16px; text-align: center; cursor: pointer;
        opacity: 0; transition: opacity 0.2s; padding: 0;
      }
      .dock:hover .close-x { opacity: 1; }
      .close-x:hover { background: #ef4444; }
    </style>
    <div class="dock" id="dock">
      <button class="sub-btn" id="btn-capture" title="保存选中的现有回答与引用">摘</button>
      <button class="sub-btn" id="btn-run" title="一键启动后台静默巡检">▶</button>
      <div class="main-pill" id="btn-open" title="打开 BrandCiteLab GEO 侧边栏">
        <span class="dot"></span>
        <div class="logo-circle">B</div>
        <span class="progress-txt" id="progress-txt">0/0</span>
        <button class="close-x" id="btn-hide" title="本次浏览暂时隐藏悬浮球">×</button>
      </div>
    </div>
  `;

  const mainPill = shadow.getElementById("btn-open");
  const progressTxt = shadow.getElementById("progress-txt");
  const btnRun = shadow.getElementById("btn-run");
  const btnHide = shadow.getElementById("btn-hide");

  function syncJobBadge(job) {
    if (job && job.running) {
      mainPill.classList.add("running");
      progressTxt.textContent = `${job.completedSteps}/${job.totalSteps}`;
      btnRun.textContent = "■";
      btnRun.title = "停止后台巡检";
    } else {
      mainPill.classList.remove("running");
      btnRun.textContent = "▶";
      btnRun.title = "一键启动后台静默巡检";
    }
  }

  chrome.storage.local.get(["currentJob"], (res) => syncJobBadge(res.currentJob));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.currentJob) {
      syncJobBadge(changes.currentJob.newValue);
    }
  });

  mainPill.addEventListener("click", (e) => {
    if (e.target === btnHide) return;
    chrome.runtime.sendMessage({ type: "OPEN_SIDEPANEL" });
  });

  const capture = shadow.getElementById("btn-capture");
  capture.onmousedown = event => event.preventDefault();
  capture.onclick = event => { if (event.isTrusted) globalThis.bclCaptureSelection?.(); };

  btnRun.addEventListener("click", () => {
    if (mainPill.classList.contains("running")) {
      chrome.runtime.sendMessage({ type: "STOP_PATROL" });
    } else {
      chrome.runtime.sendMessage({ type: "START_QUICK_PATROL" });
    }
  });

  btnHide.addEventListener("click", (e) => {
    e.stopPropagation();
    host.style.display = "none";
  });
}