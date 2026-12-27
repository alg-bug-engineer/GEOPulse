// Public catalog filters can contain "auth" or "key". Match those field
// names exactly so that authentication, api_key etc. are still removed.
function collectorPrivateParam(name) {
  if (/^(?:author|auther|keywords?)$/i.test(name)) return false;
  return /key|token|auth|session|sess[_.-]?id|^sid$|sign|cookie|password|secret|^utm_|^(code|did|iid|u_code|flow_extra|device_id|share_app_id|gclid|fbclid)$/i.test(
    name,
  );
}

// Shared by content scripts and the local reader. A fragment can also hold
// OAuth credentials or application state. Keep only document locators.
function collectorSafeHash(hash) {
  if (typeof hash !== "string" || !hash.startsWith("#") || hash.length > 4096)
    return "";
  try {
    let decoded = hash;
    for (let i = 0; i < 3 && /%[a-f\d]{2}/i.test(decoded); i++)
      decoded = decodeURIComponent(decoded);
    if (
      /[\u0000-\u001f\u007f]|(?:token|auth|session|sess[_.-]?id|sid|sign|cookie|password|secret|key|code|did|iid|utm_\w*)\s*=|%[a-f\d]{2}/i.test(
        decoded,
      )
    )
      return "";
    // Public hash-router destinations can identify distinct source pages.
    // Do not preserve arbitrary state, parameters or opaque identifiers.
    if (
      /^#\/(?:(?:home|index|about|survey|overview|introduction|guide|visit|exhibitions?|collections?|news|contact|help)\/?)?$/i.test(
        hash,
      )
    )
      return hash;
    // DeepSeek appends a page number even if the page already has a
    // named section, forum post or date anchor. Don't accept encoded state, paths,
    // query strings, credential fields or opaque mixed IDs as section names.
    const section = hash.match(
      /^#([a-zA-Z]{1,24}(?:[-_][a-zA-Z]{1,24}){0,2}|msg\d{1,10}|\d{1,10})#\d{1,4}$/,
    );
    if (
      section &&
      !collectorPrivateParam(section[1]) &&
      !/oauth|login|callback|private|access|bearer|credential|nonce|state|jwt/i.test(
        section[1],
      )
    )
      return hash;
    if (
      /^#(?:(?:content|similar|abstract|references|article|section|introduction|fulltext|related)#|page=|p|sec(?:tion)?[-_.:]?|chapter[-_.:]?)?\d+(?:[.-]\d+)*$/i.test(
        decoded,
      )
    )
      return hash;
    if (/^#(?:[\w.-]{1,128})?:~:text=[^#&=]+(?:&text=[^#&=]+)*$/i.test(decoded))
      return hash;
    return "";
  } catch {
    return "";
  }
}
