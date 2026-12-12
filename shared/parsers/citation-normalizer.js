/**
 * URL 清洗与引用去重规范化工具
 */

const EXCLUDE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|ico|css|js|woff2?|ttf|mp4|mp3|avi|mov)(\?|$)/i;

const PLATFORM_INTERNAL_HOSTS = [
  'doubao.com',
  'deepseek.com',
  'yuanbao.tencent.com',
  'moonshot.cn',
  'kimi.com',
  'chatgpt.com',
  'openai.com',
  'oaiusercontent.com',
  'perplexity.ai',
  'byteimg.com',
  'bytedance.com',
  'doubaocdn.com',
  'pstatp.com',
  'gtimg.com',
  'qpic.cn',
  'myqcloud.com',
  'w3.org',
  'schema.org'
];

export function extractBaseDomain(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
  if (!host) return '';
  if (host === 'mp.weixin.qq.com') return 'mp.weixin.qq.com';
  if (host.endsWith('.zhihu.com')) return 'zhihu.com';
  if (host.endsWith('.douyin.com') || host.endsWith('.iesdouyin.com')) return 'douyin.com';
  if (host.endsWith('.toutiao.com')) return 'toutiao.com';
  if (host.endsWith('.xiaohongshu.com')) return 'xiaohongshu.com';
  if (host.endsWith('.csdn.net')) return 'csdn.net';
  if (host.endsWith('.smzdm.com')) return 'smzdm.com';
  return host;
}

export function normalizeCitationUrl(rawUrl, pageHostname = '') {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let cleaned = rawUrl.trim().replace(/[.,;!?，。；！？）】]+$/, '');
  if (!cleaned || EXCLUDE_EXT_RE.test(cleaned)) return null;

  try {
    let url = new URL(cleaned);
    // 还原字节 wtturl 跳转链接
    if (url.hostname === 'link.wtturl.cn' && url.searchParams.has('target')) {
      const target = url.searchParams.get('target');
      if (target) url = new URL(target);
    }
    if (!['http:', 'https:'].includes(url.protocol)) return null;

    const host = url.hostname.toLowerCase();
    if (pageHostname && host === pageHostname.toLowerCase()) return null;
    if (PLATFORM_INTERNAL_HOSTS.some((h) => host === h || host.endsWith('.' + h))) {
      return null;
    }

    // 去除跟踪参数
    const paramsToDelete = ['flow_extra', 'f_link_type'];
    for (const key of [...url.searchParams.keys()]) {
      if (paramsToDelete.includes(key) || key.startsWith('utm_') || key.startsWith('spm')) {
        url.searchParams.delete(key);
      }
    }

    return {
      url: url.href,
      hostname: host,
      domain: extractBaseDomain(host)
    };
  } catch {
    return null;
  }
}

export function dedupeCitations(list, pageHostname = '') {
  const map = new Map();
  for (const item of list || []) {
    const rawUrl = typeof item === 'string' ? item : item?.url;
    const norm = normalizeCitationUrl(rawUrl, pageHostname);
    if (!norm) continue;
    const title = (typeof item === 'object' ? item?.title : '')?.trim() || norm.domain;
    if (!map.has(norm.url)) {
      map.set(norm.url, {
        url: norm.url,
        domain: norm.domain,
        title,
        citeType: item?.citeType === 'retrieved_only' ? 'retrieved_only' : 'cited'
      });
    }
  }
  return [...map.values()];
}
