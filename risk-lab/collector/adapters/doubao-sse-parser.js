/**
 * 豆包 SSE 流式响应解析器（2MB 单帧上限）
 * 基于 extension/interceptor.js createDoubaoParser 升级：
 * - 提取 block_type === 10000 正文块按 block_id/插入顺序拼装 Markdown
 * - 提取 block_type === 10040 / thinking_block 思考过程 -> thinkingText
 * - 提取 search_block 中的检索改写词 (fanoutQueries) 与全量召回网页 (retrievedUrls)
 */

export const MAX_DOUBAO_FRAME = 2 * 1024 * 1024;
export const MAX_ANSWER_LENGTH = 512 * 1024;
export const MAX_ANSWER_BLOCKS = 512;

export function createDoubaoSseParser() {
  const blocks = new Map();
  const thinkingBlocks = new Map();
  const fanoutQueries = new Set();
  const retrievedUrls = new Map();

  let length = 0;
  let valid = true;
  let finished = false;
  let messageId = null;

  function discard() {
    valid = false;
    blocks.clear();
    length = 0;
  }

  function extractSearchInfo(content) {
    try {
      const search = content?.search_block;
      if (!search || typeof search !== 'object') return;
      const queries = search.queries || search.search_queries || search.query_list;
      if (Array.isArray(queries)) {
        for (const q of queries) {
          const text = typeof q === 'string' ? q : q?.query || q?.text;
          if (text && typeof text === 'string' && text.trim()) {
            fanoutQueries.add(text.trim());
          }
        }
      }
      if (typeof search.query === 'string' && search.query.trim()) {
        fanoutQueries.add(search.query.trim());
      }
      const results = [search.results,search.search_results,search.items,search.references,
        search.video_results,search.videos].filter(Array.isArray).flat();
      if (Array.isArray(results)) {
        for (const item of results) {
          const url = item?.url || item?.link || item?.href || item?.share_url ||
            item?.video?.share_url || item?.video_info?.share_url || item?.video?.url;
          if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
            if (!retrievedUrls.has(url)) {
              retrievedUrls.set(url, {
                url,
                title: String(item?.title || item?.video?.title || item?.video_info?.title || item?.sitename || item?.site_name || '').trim()
              });
            }
          }
        }
      }
    } catch {
      // Ignore malformed auxiliary search metadata
    }
  }

  function applyBlocks(list, mode) {
    if (!Array.isArray(list)) return discard();
    if (mode === 'snapshot') {
      blocks.clear();
      length = 0;
    }
    for (const block of list) {
      const content = block?.content;
      if (!content || typeof content !== 'object') return discard();

      if (block?.block_type !== 10000) {
        if (content?.thinking_block) {
          const tid = String(block.block_id ?? 'think');
          const ttext = content.thinking_block?.text || content.thinking_block?.content || '';
          if (typeof ttext === 'string' && ttext) {
            const prev = thinkingBlocks.get(tid) || '';
            thinkingBlocks.set(tid, mode === 'append' ? prev + ttext : ttext);
          }
          continue;
        }
        if (content?.search_block) {
          extractSearchInfo(content);
          continue;
        }
        if (content?.video_block) {
          const video=content.video_block;
          extractSearchInfo({search_block:{results:[video],videos:video.videos,items:video.items}});
          continue;
        }
        if (content?.suggest_block) continue;
        // Tolerate unknown non-10000 auxiliary blocks only if explicitly marked non-text
        if (block?.block_type === 10040) continue;
        return discard();
      }

      const id = block.block_id;
      const text = content?.text_block?.text;
      if (
        (typeof id !== 'string' && !Number.isSafeInteger(id)) ||
        id === '' ||
        String(id).length > 256 ||
        typeof text !== 'string' ||
        Object.keys(content).some((key) => key !== 'text_block')
      ) {
        return discard();
      }

      const key = String(id);
      if (mode === 'snapshot' && blocks.has(key)) return discard();
      const prev = blocks.get(key) || '';
      length += text.length - (mode === 'append' ? 0 : prev.length);
      if (length > MAX_ANSWER_LENGTH || (!blocks.has(key) && blocks.size >= MAX_ANSWER_BLOCKS)) {
        return discard();
      }
      blocks.set(key, mode === 'append' ? prev + text : text);
    }
  }

  function applyBody(type, body) {
    if (body.patch_op === undefined && body.message === undefined) {
      if ('content_block' in body || 'content' in body || 'delta' in body) discard();
      return;
    }
    if (![2001, 2003].includes(type) || body.user_type === 1 || (body.role && body.role !== 'assistant')) {
      return discard();
    }
    const msg = body.message;
    const id = body.message_id ?? msg?.id;
    if (id != null) {
      if (
        (typeof id !== 'string' && !Number.isSafeInteger(id)) ||
        String(id).length > 256 ||
        (messageId != null && messageId !== id)
      ) {
        return discard();
      }
      messageId = id;
    }

    if (body.patch_op !== undefined && msg === undefined) {
      if (!Array.isArray(body.patch_op)) return discard();
      for (const op of body.patch_op) {
        if (op?.patch_type !== 1 && op?.patch_type !== 2) return discard();
        applyBlocks(op.patch_value?.content_block, op.patch_type === 1 ? 'append' : 'replace');
        if (!valid) return;
      }
    } else if (body.patch_op === undefined && msg?.role === 'assistant' && msg.user_type !== 1) {
      applyBlocks(msg.content_block, body.is_delta === true ? 'append' : 'snapshot');
    } else {
      discard();
    }
  }

  function readFrameData(data) {
    if (finished || !data || data === '[DONE]') return null;
    try {
      const frame = JSON.parse(data);
      const done = frame.event_type === 2003;
      const body = typeof frame.event_data === 'string' ? JSON.parse(frame.event_data) : frame.event_data;
      if (frame.error || body?.error || frame.code || body?.code || frame.error_code || body?.error_code) {
        discard();
      }
      if (frame.event_type === 2001 && !body) discard();
      if (body != null && (typeof body !== 'object' || Array.isArray(body))) discard();
      if (valid && body) applyBody(frame.event_type, body);
      if (done) {
        finished = true;
        const answerText = valid ? [...blocks.values()].filter(Boolean).join('\n\n').trim() : '';
        const thinkingText = [...thinkingBlocks.values()].filter(Boolean).join('\n').trim();
        const result = {
          isDoneToken: true,
          valid,
          answerText,
          thinkingText,
          fanoutQueries: [...fanoutQueries],
          retrievedUrls: [...retrievedUrls.values()]
        };
        discard();
        return result;
      }
    } catch {
      discard();
    }
    return null;
  }

  function parseFullSseBody(rawBody) {
    const lines = String(rawBody || '').split(/\r\n|[\r\n]/);
    let frameData = '';
    let finalResult = null;
    for (const line of lines) {
      if (!line) {
        if (frameData) {
          const res = readFrameData(frameData);
          if (res) finalResult = res;
          frameData = '';
        }
        continue;
      }
      if (line.startsWith('data:')) {
        const part = line.slice(5).replace(/^ /, '');
        if (frameData.length + part.length + 1 > MAX_DOUBAO_FRAME) {
          discard();
          frameData = '';
        } else {
          frameData = frameData ? frameData + '\n' + part : part;
        }
      }
    }
    if (frameData) {
      const res = readFrameData(frameData);
      if (res) finalResult = res;
    }
    if (finalResult) return finalResult;
    // Fallback if stream ended before event_type 2003
    const partialAnswer = valid ? [...blocks.values()].filter(Boolean).join('\n\n').trim() : '';
    return {
      isDoneToken: false,
      valid: valid && Boolean(partialAnswer),
      answerText: partialAnswer,
      thinkingText: [...thinkingBlocks.values()].filter(Boolean).join('\n').trim(),
      fanoutQueries: [...fanoutQueries],
      retrievedUrls: [...retrievedUrls.values()]
    };
  }

  return { readFrameData, parseFullSseBody, discard };
}

// STREAM_CHUNK carries search results independently of the answer deltas.
// Prefer the UTF-8 fetch copy over the duplicate (sometimes misdecoded) CDP body.
export function doubaoSearch(bodies) {
  for (const raw of [...bodies].reverse()) {
    if (typeof raw !== 'string' || !raw.includes('search_query_result_block')) continue;
    const queries = new Set(), urls = new Map();
    let summary = '';
    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith('data:') || line.length > MAX_DOUBAO_FRAME ||
          !line.includes('search_query_result_block')) continue;
      let frame;
      try {
        frame = JSON.parse(line.slice(5));
        if (typeof frame.event_data === 'string') frame = JSON.parse(frame.event_data);
      } catch { continue; }
      if (!Array.isArray(frame?.patch_op)) continue;
      for (const patch of frame.patch_op) {
        const blocks = patch?.patch_value?.content_block;
        if (!Array.isArray(blocks)) continue;
        for (const block of blocks) {
          const search = block?.content?.search_query_result_block;
          if (!search) continue;
          if (typeof search.summary === 'string') summary = search.summary;
          if (Array.isArray(search.queries)) for (const q of search.queries) {
            if (typeof q === 'string' && q.trim()) queries.add(q.trim());
          }
          if (!Array.isArray(search.results)) continue;
          for (const result of search.results) {
            const card = result?.text_card || result?.video_card;
            const url = card?.main_site_url || card?.url || card?.share_url;
            if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) continue;
            urls.set(url, { url, title: String(card.title || card.video_captions || '').trim() });
          }
        }
      }
    }
    if (queries.size || urls.size) return { queries: [...queries], sources: [...urls.values()], summary };
  }
  return { queries: [], sources: [], summary: '' };
}
