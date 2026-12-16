import {
  PROTOCOL_VERSION,
  expandTaskBatch,
  validateCaptureResultBundle,
} from "../protocol/schema.mjs";

function headers(token) {
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function callJson(url, options = {}, fetchFn = fetch) {
  const res = await fetchFn(url, {
    signal: AbortSignal.timeout(15000),
    ...options,
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`网关返回非 JSON 响应 (${res.status})`);
  }
  if (!res.ok) throw new Error(data.error || `网关 HTTP ${res.status}`);
  return data;
}

export function createGatewayClient(gatewayUrl, token = "", fetchFn = fetch) {
  const base = String(gatewayUrl || "http://127.0.0.1:5196").replace(/\/$/, "");
  return {
    base,
    getStatus: () => callJson(`${base}/api/v1/gateway/status`, { headers: headers(token) }, fetchFn),
    listBatches: () => callJson(`${base}/api/v1/gateway/batches`, { headers: headers(token) }, fetchFn),
    claimTasks: (payload) =>
      callJson(
        `${base}/api/v1/gateway/claim`,
        { method: "POST", headers: headers(token), body: JSON.stringify(payload) },
        fetchFn,
      ),
    heartbeat: (payload) =>
      callJson(
        `${base}/api/v1/gateway/heartbeat`,
        { method: "POST", headers: headers(token), body: JSON.stringify(payload) },
        fetchFn,
      ),
    submitResults: (bundle) =>
      callJson(
        `${base}/api/v1/gateway/submit`,
        { method: "POST", headers: headers(token), body: JSON.stringify(bundle) },
        fetchFn,
      ),
  };
}

export function parseBatchFileContent(jsonText) {
  const raw = typeof jsonText === "string" ? JSON.parse(jsonText) : jsonText;
  return expandTaskBatch(raw);
}

export function buildExportBundle(completedRows, collectorId = "mac-collector-local") {
  const results = completedRows.map((row) => JSON.parse(row.result_json));
  return validateCaptureResultBundle({
    protocol_version: PROTOCOL_VERSION,
    batch_id: results[0]?.batch_id || "local_export",
    collector_id: collectorId,
    results,
  });
}
