// Completion bodies only. Some provider events include account or device
// metadata alongside public text. Do not forward those fields to persistence.
function cleanFrame(key, value, context) {
  if (
    /^(?:ack_client_meta|fetch_token|access_token|refresh_token|session_token|auth_token|api_key|client_secret|password|cookie|authorization|token|inner_.*|sec_sender|sender_id|creator_id|speaker_id|user_id|device_id|ttwid|email|phone)$/i.test(
      key,
    )
  ) {
    return undefined;
  }
  if (key === "event_data" && typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value, cleanFrame));
    } catch {
      return undefined;
    }
  }
  if (
    typeof value === "number" &&
    !Number.isSafeInteger(value) &&
    context?.source &&
    JSON.rawJSON
  ) {
    return JSON.rawJSON(context.source);
  }
  return value;
}

function cleanSse(body) {
  return body
    .split(/(?<=\n)/)
    .map((line) => {
      if (!line.startsWith("data:") || line.trim().endsWith("[DONE]")) return line;
      const prefix = line.match(/^data: */)[0];
      const suffix = line.match(/[\r\n]*$/)[0];
      try {
        return prefix + JSON.stringify(JSON.parse(line.slice(5), cleanFrame)) + suffix;
      } catch {
        return prefix + "[INVALID_FRAME]" + suffix;
      }
    })
    .join("");
}

function clean(raw, platform) {
  const belongs =
    platform === "doubao"
      ? /^event: *(?:SSE_ACK|FULL_MSG_NOTIFY|STREAM_CHUNK|STREAM_MSG_NOTIFY|CHUNK_DELTA|SSE_REPLY_END)|^data:.*"event_type"\s*:\s*200[13]/m
      : platform === "deepseek"
        ? /^event: *(?:ready|update_chat_status|update_session)|^data:.*"(?:response|response_message_id|response\/.*)"/m
        : /^data:\s*(?:\{|\[DONE\])|^event:/m;

  for (const [obj, key] of [
    [raw, "cdpBodies"],
    [raw.page, "fetchSseBodies"],
    [raw.dom, "fetchSseBodies"],
  ]) {
    if (Array.isArray(obj?.[key])) {
      obj[key] = obj[key]
        .filter((body) => typeof body === "string" && belongs.test(body))
        .map(cleanSse);
    }
  }
  return raw;
}

module.exports = { clean, cleanSse };
