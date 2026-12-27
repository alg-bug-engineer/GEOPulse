// Only these platforms can receive batch work. Archive display names and
// organic recording permissions never grant access to a composer.
const destinations = Object.freeze({
  豆包: "https://www.doubao.com/chat/",
  DeepSeek: "https://chat.deepseek.com/",
  腾讯元宝: "https://yuanbao.tencent.com/",
  Kimi: "https://www.kimi.com/",
  Perplexity: "https://www.perplexity.ai/",
});
const defaults = {
  mode: "serial",
  surface: "tab",
  delayed: "window",
  interval: 180,
  check: 30,
  timeout: 10,
  stable: 25,
  limit: 2,
};
const ranges = {
  interval: [30, 86400],
  check: [30, 600],
  timeout: [2, 1440],
  stable: [5, 600],
  limit: [2, Object.keys(destinations).length],
};
function validateSchedule(s) {
  if (!["serial", "parallel"].includes(s?.mode)) return "请选择执行方式";
  if (s.delayed != null && !["window", "wait"].includes(s.delayed))
    return "请选择后台回显延迟时的处理方式";
  for (const [key, [min, max]] of Object.entries(ranges)) {
    if (!Number.isInteger(s[key]) || s[key] < min || s[key] > max)
      return "请填写范围内的整数";
  }
  if (s.timeout * 60 <= s.check + Math.ceil(s.stable / s.check) * s.check)
    return "超时需大于首次检查和稳定确认所需的总时间";
  return "";
}
function storedSchedule(schedule) {
  // Keep the original interval, timeout and surface from six-site installs.
  if (schedule?.limit === 6) schedule = { ...schedule, limit: ranges.limit[1] };
  return validateSchedule(schedule)
    ? { ...defaults }
    : { ...defaults, ...schedule };
}
async function readSchedule() {
  const { schedule } = await chrome.storage.local.get("schedule");
  return storedSchedule(schedule);
}

const archiveDestinations = Object.freeze({
  ...destinations,
  ChatGPT: "https://chatgpt.com/",
});
function canBatch(platform) {
  return typeof platform === "string" && Object.hasOwn(destinations, platform);
}
function batchPage(platform, url) {
  if (!canBatch(platform) || !URL.canParse(url)) return false;
  const { protocol, origin } = new URL(url);
  return (
    protocol === "https:" &&
    (origin === new URL(destinations[platform]).origin ||
      (platform === "Kimi" && origin === "https://kimi.moonshot.cn") ||
      (platform === "Perplexity" && origin === "https://perplexity.ai"))
  );
}
