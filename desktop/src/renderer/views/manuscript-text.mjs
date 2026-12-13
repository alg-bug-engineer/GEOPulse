export {publicationMarkdown,publicationTypography,cleanExcerpt} from '../../../../shared/metrics/manuscript.js'

// Plain clipboard fallback for editors that strip HTML and embedded images.
export function plainManuscript(root) {
  function read(node) {
    const children = Array.from(node.childNodes || [])
    const nodes = children.filter(c => c.nodeType === 1)
    const tag = node.nodeName
    if (node.nodeType === 3) return node.nodeValue || ''
    if (tag === 'BR') return '\n'
    if (tag === 'IMG') return node.getAttribute('alt') || ''
    if (tag === 'UL' || tag === 'OL') {
      const start = Number(node.getAttribute('start') || 1)
      return nodes.map((li,i) => (tag === 'OL' ? String(start+i)+'. ' : '• ') + read(li).trim()).join('\n')
    }
    if (tag === 'TR') return nodes.map(c => read(c).trim()).join('\t')
    if (['TABLE','THEAD','TBODY','TFOOT'].includes(tag)) return nodes.map(read).join('\n')
    if (tag === 'BUTTON' || tag === 'INPUT') return ''
    const text = children.map(read).join('')
    if (tag === 'A') {
      const url = node.getAttribute('href')
      if (/^https?:\/\//i.test(url) && url !== text) return text + '（' + url + '）'
    }
    return text
  }
  return Array.from(root.children).map(node => read(node).trim()).filter(Boolean).join('\n\n')
}
