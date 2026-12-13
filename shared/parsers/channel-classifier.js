/**
 * 来源域名 -> 渠道归类 × 内容形态识别引擎
 */

import { extractBaseDomain } from './citation-normalizer.js';

export const CHANNEL_RULES = [
  { channel: '科技媒体', format: '实测对比与选购图文', domains: ['ithome.com','stdaily.com','c114.com.cn','chinaz.com','martech.zone','newrank.cn'] },
  { channel: '云厂商开发者社区', format: '社区问答与售后讨论', domains: ['developer.volcengine.com','bbs.huaweicloud.com','developer.cloud.tencent.com','developer.aliyun.com'] },
  { channel: '开发者工具库', format: '品牌官网与参数文档', domains: ['pypi.org','apify.com'] },
  { channel: '抖音', format: '抖音类型未确认', domains: ['douyin.com', 'iesdouyin.com'] },
  { channel: '今日头条', format: '实测对比与选购图文', domains: ['toutiao.com', 'ixigua.com'] },
  { channel: '知乎', format: '社区问答与售后讨论', domains: ['zhihu.com', 'zhuanlan.zhihu.com'] },
  { channel: '小红书', format: '实测对比与选购图文', domains: ['xiaohongshu.com', 'xhslink.com'] },
  { channel: 'CSDN', format: '社区问答与售后讨论', domains: ['csdn.net', 'juejin.cn', 'cnblogs.com'] },
  { channel: '微信公众号', format: '实测对比与选购图文', domains: ['mp.weixin.qq.com'] },
  { channel: '什么值得买', format: '实测对比与选购图文', domains: ['smzdm.com'] },
  {
    channel: '海外网站',
    format: '社区问答与售后讨论',
    domains: ['g2.com', 'reddit.com', 'capterra.com', 'youtube.com', 'github.com']
  }
];

function matchesDomain(host, domainRule) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  const d = String(domainRule || '').toLowerCase().replace(/^www\./, '');
  return h === d || h.endsWith('.' + d);
}

export function classifyCitation(rawUrl, ownedDomains = []) {
  let hostname = '';
  let pathname = '';
  try {
    const u = new URL(rawUrl);
    hostname = u.hostname.toLowerCase();
    pathname = u.pathname.toLowerCase();
  } catch {
    hostname = String(rawUrl || '').toLowerCase();
  }

  const domain = extractBaseDomain(hostname);

  // 1. 优先匹配品牌自有官网域名
  if ((ownedDomains || []).some((od) => matchesDomain(hostname, od))) {
    return {
      domain: domain || hostname,
      channelCategory: '品牌官网',
      contentFormat: '品牌官网与参数文档',
      isOwned: true
    };
  }

  // 2. 匹配预置渠道规则
  let channelCategory = '其他';
  let contentFormat = '实测对比与选购图文';
  for (const rule of CHANNEL_RULES) {
    if (rule.domains.some((d) => matchesDomain(hostname, d))) {
      channelCategory = rule.channel;
      contentFormat = rule.format;
      break;
    }
  }

  if (channelCategory === '抖音' && /\/note\//.test(pathname)) contentFormat = '实测对比与选购图文';
  // 3. 依据 URL 路径特征微调内容形态
  if (/(\/video\/|\/shorts\/|\/zvideo\/)/.test(pathname)) {
    contentFormat = '短视频实拍与口播';
  }

  return {
    domain: domain || hostname,
    channelCategory,
    contentFormat,
    isOwned: false
  };
}
