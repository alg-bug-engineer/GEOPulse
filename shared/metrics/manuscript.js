// Normalize new output before saving and apply the same typography to existing drafts on display.
// CommonMark requires whitespace beside some emphasis delimiters. Use an
// invisible boundary for parsing, removed immediately afterwards by the plugin.
const boundary = '\u200a\u200a'
const pair = /(?<!\*)\*\*(?!\*)([^\n*]+)\*\*(?!\*)/gu

function prose(text, plain) {
  const normalized = text.replace(/(?:\\+\*){2}/g, '**')
    .replace(/(?<=\d)\*+(?=\d)/g, s => '&#42;'.repeat(s.length))
  const result = normalized.replace(pair, (_, value) => {
    if (plain) return value
    return boundary + '**' + value.trim() + '**' + boundary
  })
  return plain ? result.replaceAll('&#42;', '*') : result
}

// Remove Markdown escapes left by rich-text imports. Do not touch arithmetic,
// masked IDs, Windows paths, inline code or fenced code examples.
export function publicationMarkdown(raw, plain = false) {
  let fence = ''
  return raw.replace(/\r\n?/g, '\n').replace(/^```(?:markdown|md)\s*\n([\s\S]+)\n```\s*$/i, '$1')
    .split('\n').map(line => {
      const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1]
      if (marker) {
        if (!fence) fence = marker
        else if (marker.startsWith(fence)) fence = ''
        return line
      }
      if (fence) return line
      return line.split(/(`+[^`\n]*`+)/g).map((part,i) => i%2 ? part : prose(part, plain)).join('')
        .replace(/^(?:\s*\\+)\s*$/, '')
        .replace(/([。？！：；，、）”》】*\u200a\p{Script=Han}])\\+$/u, '$1')
    }).join('\n')
}

// Accept explicit line breaks in tables without enabling arbitrary HTML.
export function publicationTypography() {
  function visit(node) {
    if (node.type === 'text') node.value = node.value.replaceAll(boundary, '')
    if (node.type === 'html' && /^<br\s*\/?>$/i.test(node.value)) node.type = 'break'
    node.children?.forEach(visit)
  }
  return visit
}

export function cleanExcerpt(raw) {
  return publicationMarkdown(raw, true)
    .replace(/^```图解[^\n]*\n([\s\S]*?)^```[ \t]*$/gm, (_, text) => text.trim()
      .replace(/^(流程|标注|对照|条形)\|/, '')
      .replace(/^[@#!]/gm, '').replaceAll('|', ' · '))
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^(\|[ :|-]+)\|$/gm, '')
}
