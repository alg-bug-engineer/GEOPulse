'use strict';

const BCL_API_BASE = 'https://brandcitelab.com';
const BCL_TOKEN_KEY = 'bclCloudToken';

function isNewerExtensionVersion(latest, installed) {
  const parse = value => {
    if (typeof value !== 'string') return null;
    const parts = value.split('.');
    if (parts.length > 4 || parts.some(n => !/^(0|[1-9]\d{0,4})$/.test(n) || Number(n) > 65535)) return null;
    return parts.map(Number);
  };
  const next = parse(latest);
  const current = parse(installed);
  if (!next || !current) return false;
  for (let i = 0; i < 4; i++) {
    const diff = (next[i] ?? 0) - (current[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

async function checkExtensionUpdate() {
  // Public release metadata never needs the user's cloud token or cookies.
  let latest;
  try {
    const response = await fetch(BCL_API_BASE + '/api/extension/version', {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return;
    latest = (await response.json())?.version;
  } catch {
    // Offline patrols remain usable. The next panel opening will check again.
    return;
  }
  if (!isNewerExtensionVersion(latest, chrome.runtime.getManifest().version)) return;
  const notice = document.getElementById('extension-update');
  document.getElementById('latest-version').textContent = 'v' + latest;
  document.getElementById('dismiss-update').onclick = () => { notice.hidden = true; };
  notice.hidden = false;
}

async function getCloudToken() {
  const res = await chrome.storage.local.get(BCL_TOKEN_KEY);
  return (res[BCL_TOKEN_KEY] || '').trim();
}

async function bclFetch(path, options = {}) {
  const token = await getCloudToken();
  if (!token) throw new Error('请先绑定 BrandCiteLab 云空间 Token');
  const res = await fetch(BCL_API_BASE + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || '云端请求失败 (' + res.status + ')');
  return data;
}

async function syncSnapshotToCloud(snap, statusEl, btnEl) {
  if (!snap) {
    if (statusEl) statusEl.textContent = '暂无可同步的巡检快照，请先完成一次巡检。';
    return;
  }
  if (btnEl) btnEl.disabled = true;
  if (statusEl) statusEl.textContent = '正在同步至 BrandCiteLab 云端…';
  try {
    await bclFetch('/api/sync/snapshot', { method: 'POST', body: JSON.stringify(snap) });
    if (statusEl) statusEl.textContent = '已同步「' + snap.brand + ' · ' + snap.dateLabel + '」至云空间！';
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message;
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function refreshCloudStatus() {
  const statusEl = document.getElementById('cloud-status');
  const tokenInput = document.getElementById('cloud-token');
  const syncBtn = document.getElementById('btn-sync-cloud');
  const liveSyncBtn = document.getElementById('btn-sync-live');
  const pullBtn = document.getElementById('cloud-pull');
  if (!statusEl) return;

  const token = await getCloudToken();
  if (!token) {
    statusEl.textContent = '未绑定 · 可免费本地巡检，或登录 brandcitelab.com/app 获取 Token 同步云端。';
    if (syncBtn) syncBtn.disabled = true;
    if (liveSyncBtn) liveSyncBtn.disabled = true;
    if (pullBtn) pullBtn.disabled = true;
    return;
  }
  if (tokenInput && !tokenInput.value) tokenInput.value = token;
  try {
    const me = await bclFetch('/api/me');
    const creditsText = me.user.plan === 'pro'
      ? 'Pro · 余量 ' + me.user.credits + ' 次'
      : '云端 AI 余量 ' + me.user.credits + ' 次';
    statusEl.textContent = '已绑定：' + me.user.email + ' · ' + creditsText;
    if (syncBtn) syncBtn.disabled = false;
    if (pullBtn) pullBtn.disabled = false;
    if (liveSyncBtn) liveSyncBtn.disabled = !historyCache.length;
  } catch (err) {
    statusEl.textContent = '云端状态异常：' + err.message;
    if (syncBtn) syncBtn.disabled = true;
    if (pullBtn) pullBtn.disabled = true;
    if (liveSyncBtn) liveSyncBtn.disabled = true;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  void checkExtensionUpdate();
  const saveBtn = document.getElementById('cloud-save');
  const oneclickBtn = document.getElementById('cloud-oneclick');
  const clearBtn = document.getElementById('cloud-clear');
  const openBtn = document.getElementById('cloud-open');
  const pullBtn = document.getElementById('cloud-pull');
  const syncBtn = document.getElementById('btn-sync-cloud');
  const liveSyncBtn = document.getElementById('btn-sync-live');

  if (openBtn) openBtn.onclick = () => chrome.tabs.create({ url: BCL_API_BASE + '/app' });
  if (oneclickBtn) oneclickBtn.onclick = () => chrome.tabs.create({ url: BCL_API_BASE + '/auth/extension' });

  if (saveBtn) {
    saveBtn.onclick = async () => {
      const val = (document.getElementById('cloud-token')?.value || '').trim();
      if (!val) {
        document.getElementById('cloud-status').textContent = '请先粘贴 Token。';
        return;
      }
      await chrome.storage.local.set({ [BCL_TOKEN_KEY]: val });
      await refreshCloudStatus();
    };
  }

  if (pullBtn) {
    pullBtn.onclick = async () => {
      const statusEl = document.getElementById('cloud-status');
      pullBtn.disabled = true;
      try {
        const res = await bclFetch('/api/extension/config');
        if (!res.hasConfig || !res.config) {
          statusEl.textContent = '云端暂无品牌档案，请先在控制台「品牌与题库」创建保存。';
          return;
        }
        const cfg = res.config;
        if (typeof applySavedConfig === 'function') {
          applySavedConfig({
            brand: cfg.brand,
            competitors: cfg.competitors,
            prompts: cfg.prompts,
            platforms: cfg.platforms
          });
        }
        if (document.getElementById('category') && cfg.category) document.getElementById('category').value = cfg.category;
        if (document.getElementById('audience') && cfg.audience) document.getElementById('audience').value = cfg.audience;
        statusEl.textContent = '已从云端拉取品牌「' + cfg.brand + '」及 ' + (cfg.prompts || []).length + ' 条题词！';
      } catch (err) {
        statusEl.textContent = err.message;
      } finally {
        pullBtn.disabled = false;
      }
    };
  }

  if (clearBtn) {
    clearBtn.onclick = async () => {
      await chrome.storage.local.remove(BCL_TOKEN_KEY);
      if (document.getElementById('cloud-token')) document.getElementById('cloud-token').value = '';
      await refreshCloudStatus();
    };
  }

  if (syncBtn) {
    syncBtn.onclick = () => {
      const snap = typeof selectedHistoryId === 'string' && selectedHistoryId
        ? historyCache.find(x => x.id === selectedHistoryId)
        : historyCache[0];
      syncSnapshotToCloud(snap, document.getElementById('cloud-sync-status'), syncBtn);
    };
  }

  if (liveSyncBtn) {
    liveSyncBtn.onclick = () => {
      syncSnapshotToCloud(historyCache[0], document.getElementById('live-sync-status'), liveSyncBtn);
    };
  }

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    if (changes[BCL_TOKEN_KEY]) {
      const nextTok = (changes[BCL_TOKEN_KEY].newValue || '').trim();
      const tokenInput = document.getElementById('cloud-token');
      if (tokenInput) tokenInput.value = nextTok;
      await refreshCloudStatus();
    }
    if (changes.lastCloudSync?.newValue && document.getElementById('live-sync-status')) {
      const info = changes.lastCloudSync.newValue;
      document.getElementById('live-sync-status').textContent = info.message || '';
    }
    if (changes.patrolHistory) {
      const token = await getCloudToken();
      if (liveSyncBtn) liveSyncBtn.disabled = !(token && (changes.patrolHistory.newValue || []).length);
    }
  });

  refreshCloudStatus();
});
