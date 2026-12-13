import { publicationMarkdown } from '../metrics/manuscript.js'

// Only peel complete transport wrappers. Never search through a response for
// the "best" article, or fill in a missing title from outside the manuscript.
const ambiguous = () => Error('模型返回了多份稿件或格式不明确，请只输出一篇完整正文')
const thought = /<\/?(?:think|thinking|reasoning|analysis)\b[^<>]*>/i
const incomplete = () => Error('模型返回的思考区块未能完整分离，请重新生成正文')
function introduction(line) {
  if (!line || line.length > 100) return false
  const intro = line.replace(/^(?:好的|当然可以|没问题|可以的)[！!，,。:：\s]*/, '')
  if (!intro || /^(?:sure[!,.]?\s*)?here(?:['’]s| is) (?:your|the) (?:requested )?(?:article|draft|markdown|script)[.:]?$/i.test(intro)) return true
  const rest = intro.replace(/^(?:(?:以下|下面)(?:是|为)|这里是|这是)/, '').trim()
  if (rest === intro) return false
  return /^(?:(?:为[你您]|根据|按[你您]|按照|[你您]|一篇|一份|完整|改写|修订|修改|优化|最终|标题|图文|Markdown|FAQ)[^。！？]*)?(?:稿件|成稿|稿|文章|正文|文案|脚本|内容|版本|问答|简报|图文|Markdown|FAQ)[：:。!！]?$/i.test(rest)
}

// OpenAI-compatible gateways may stream multiple text blocks in one message.
// Never forward reasoning blocks to the next call or save them as an outline.
export function messageText(value) {
  if (Array.isArray(value)) value=value.filter(block=>['text','output_text'].includes(block?.type)&&typeof block.text==='string')
    .map(block=>block.text).join('')
  return typeof value==='string'?value:''
}

export function responseText(value) {
  let text=messageText(value).replace(/\r\n?/g, '\n').trim()
  if (!text) throw Error('模型没有返回内容')
  while (true) {
    const opening=text.match(/^<(think|thinking|reasoning|analysis)\b[^<>]*>/i)
    if (!opening) return text
    const inner=text.slice(opening[0].length)
    const end=inner.match(thought)
    if (!end || end[0].toLowerCase().replace(/\s/g, '') !== '</' + opening[1].toLowerCase() + '>') throw incomplete()
    text=inner.slice(end.index+end[0].length).trim()
    if (!text) throw Error('模型没有返回内容')
  }
}

export function outlineText(raw){
  const text=responseText(raw)
  if(thought.test(text))throw incomplete()
  return text.slice(0,3600)
}

function unwrap(value) {
  let text=messageText(value)
  if(!text.trim())return ''
  for (let i = 0; i < 10; i++) {
    text=responseText(text)
    const split = text.indexOf('\n')
    const first = split < 0 ? text : text.slice(0,split).trim()
    if (split >= 0 && introduction(first)) {
      const next = text.slice(split + 1).trimStart()
      if (/^(?:[#＃]|`{3,}|~{3,}|\{|<(?:think|thinking|reasoning|analysis)\b)/i.test(next) ||
          introduction(next.split('\n',1)[0])) {
        text = next
        continue
      }
    }
    const fence = first.match(/^(`{3,}|~{3,})\s*(md|markdown|json)?$/i)
    if (fence && split >= 0) {
      const last = text.lastIndexOf('\n')
      const end = text.slice(last + 1).trim()
      const inside = text.slice(split + 1,last).trim()
      if (!fence[2] && !/^(?:[#＃]|\{\s*")/.test(inside)) return text
      if (!end.startsWith(fence[1]) || !/^(`+|~+)$/.test(end)) throw ambiguous()
      text = inside
      continue
    }
    if (/^(?:\{|\[\s*["{])/.test(text)) {
      // JSON.parse silently drops all but the last occurrence of a repeated key.
      const keys = Array.from(text.matchAll(/[{,]\s*"(article|markdown|content)"\s*:/g), m => m[1])
      if (new Set(keys).size !== keys.length) throw ambiguous()
      let parsed
      try { parsed = JSON.parse(text) } catch { throw ambiguous() }
      const candidates = ['article','markdown','content'].map(key => parsed?.[key])
        .filter(s => typeof s === 'string' && s.trim()).map(s => s.trim())
      if (new Set(candidates).size !== 1) throw ambiguous()
      text = candidates[0].replace(/\r\n?/g,'\n')
      continue
    }
    return text
  }
  throw ambiguous()
}

// Hide inline literals while normalizing text and detecting table columns.
// Include the sentinel itself so input can contain any Unicode character.
const keep = /\uFDD0|(`+)[^`\n]*\1|\$\$[^$\n]*\$\$|\$[^$\n]+\$|\\\([^\n]*?\\\)|\\\[[^\n]*?\\\]|https?:\/\/[^\s<>）)｜|]+|(?<=[\w)])(?:\*+|[ \t]+\*+[ \t]+)(?=[\w(])|\\[|｜]/g
const separator = /^:?-+:?$/
function columns(line) {
  const cells = line.trim().replace(/^[|｜]|[|｜]$/g,'').split(/[|｜]/)
  return cells.map(s => s.trim())
}

function tables(lines) {
  // A pipe in a headline, a quoted price or a formula is not a table.
  for (let i = 1; i < lines.length; i++) {
    const cells = columns(lines[i])
    if (cells.length < 2 || !cells.every(c => separator.test(c)) || columns(lines[i-1]).length !== cells.length) continue
    let j = i - 1
    while (j < lines.length && columns(lines[j]).length === cells.length) {
      lines[j] = lines[j].replaceAll('｜','|')
      j++
    }
    i = j - 1
  }
}

export function normalizeDraft(raw) {
  const text = unwrap(raw)
  const literals = []
  const hide = value => { literals.push(value); return '\uFDD0' }
  let fence = '', titles = 0
  const lines = text.split('\n').map((line,index,source) => {
    const trimmed = line.trim()
    if (fence) {
      if (trimmed === fence || (trimmed.startsWith(fence) && /^(`+|~+)$/.test(trimmed))) fence = ''
      return hide(line)
    }
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (marker || trimmed === '$$' || trimmed === '\\[') {
      fence = marker?.[1] || (trimmed === '$$' ? '$$' : '\\]')
      return hide(line)
    }
    if (/^(?: {4}|\t)/.test(line)) return hide(line)
    const plain = line.replace(keep,hide)
    if (thought.test(plain)) throw incomplete()
    const heading = plain.match(/^ {0,3}([#＃]{1,6})(?![#＃])([^\n]+)$/)
    if (heading && heading[2].trim()) {
      // Keep trailing social tags and in-text issue numbers. A second compact
      // title followed by another body is ambiguous, just like a spaced H1.
      if (index && heading[1].length === 1 && !/^\s/.test(heading[2]) &&
          (index === source.length - 1 || /[#＃]/.test(heading[2]) || /^\d+(?:\s|$)/.test(heading[2]))) {
        return publicationMarkdown(plain,true)
      }
      if (heading[1].length === 1 && ++titles > 1) throw ambiguous()
      return '#'.repeat(heading[1].length) + ' ' + publicationMarkdown(heading[2].trimStart(),true)
    }
    return publicationMarkdown(plain,true)
  })
  if (fence) throw Error('稿件含未闭合的代码、图解或公式，请检查原文')
  tables(lines)
  let index = 0
  return lines.join('\n').replace(/\uFDD0/g, () => literals[index++])
}
