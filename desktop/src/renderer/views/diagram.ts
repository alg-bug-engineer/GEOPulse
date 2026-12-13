// A 图解 fence is editable text. Keep the PNG, accessible label and copy output
// based on the same data. Only old articles use # headings for multiple paths.
type Row = string[]
type Figure = {
  kind: '流程' | '对照' | '标注' | '条形'
  title: string
  subtitle: string
  note: string
  sections: { heading: string; rows: Row[] }[]
}

function clean(line: string) {
  return line.replace(/\*\*|__|`/g, '').trim()
}

function readFigure(text: string): Figure | null {
  if (!text || text.length > 6000) return null
  const [first, ...lines] = text.split(/\r?\n/).map(clean).filter(Boolean)
  if (!first || !lines.length) return null
  const type = first.match(/^(流程|对照|标注|条形)图?\s*[|｜]\s*(.+)$/)
  if (!type && /^(流程|对照|标注|条形)图?\s*[|｜]$/.test(first)) return null
  const kind = (type?.[1] || '流程') as Figure['kind']
  const title = type?.[2] || first
  const subtitle = lines[0]?.startsWith('@') ? lines.shift()!.slice(1).trim() : ''
  const note = lines.at(-1)?.startsWith('!') ? lines.pop()!.slice(1).trim() : ''
  const sections: Figure['sections'] = []
  if (lines.length > 24 || title.length > 120) return null
  for (const line of lines) {
    if (!type && line.startsWith('#')) {
      sections.push({ heading: line.slice(1).trim(), rows: [] })
      continue
    }
    if (!sections.length) sections.push({ heading: '', rows: [] })
    const cells = line.split(/[|｜]/).map(clean)
    if (!cells[0] || (kind === '对照' && (cells.length !== 3 || cells.some(c => !c)))) return null
    sections.at(-1)!.rows.push(kind === '对照' ? cells : [cells[0], cells.slice(1).join(' · ')])
  }
  const rows = sections[0]?.rows
  if (!rows || rows.length < (kind === '对照' ? 3 : 2) || sections.some(s => !s.rows.length)) return null
  return { kind, title, subtitle, note, sections }
}

export function diagramText(text: string) {
  const fig = readFigure(text)
  if (!fig) return ''
  return [fig.title, fig.subtitle, ...fig.sections.flatMap(s => [
    s.heading, ...s.rows.map(row => row.filter(Boolean).join(' · '))
  ]), fig.note].filter(Boolean).join('\n')
}

// Plot comparable quantities only. Do not invent units, dates, sources or values.
function barScale(rows: Row[], note: string) {
  if (!note || /待补|待填|未知|无来源|暂无/.test(note)) return null
  const data = rows.map(([, value]) => value.match(/^(\d+(?:\.\d+)?)\s*([%％]|[a-zA-Z\u4e00-\u9fff]+(?:\/[a-zA-Z\u4e00-\u9fff]+)?)$/))
  const unit = data[0]?.[2]
  if (!unit || data.some(m => !m || m[2] !== unit)) return null
  const values = data.map(m => Number(m![1]))
  const max = Math.max(...values)
  if (!Number.isFinite(max) || max <= 0) return null
  const scale = /[%％]/.test(unit) ? Math.max(100, max) : max
  return values.map(value => value / scale)
}

const ink = '#1e292b', muted = '#505e60', rule = '#c8d0ce'
const teal = '#1d6058', rust = '#914327', slate = '#365773'
const pad = 72, width = 1600, span = width - pad * 2
const serif = '"Songti SC", "STSong", "SimSun", serif'
const sans = 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif'

export function poster(text: string): string {
  const fig = readFigure(text)
  if (!fig) return ''
  const canvas = document.createElement('canvas')
  canvas.width = width
  const context = canvas.getContext('2d')
  if (!context) return ''
  const ctx = context
  const { note } = fig
  // Measure before allocating the full canvas, so longer captions can wrap
  // without compressing the type or clipping the last line.
  const paint: Array<() => void> = []
  function box(x: number, y: number, w: number, h: number, fill: string) {
    paint.push(() => {
      ctx.fillStyle = fill
      ctx.fillRect(x, y, w, h)
    })
  }
  function line(x: number, y: number, w: number, color = rule, thickness = 2) {
    box(x, y, w, thickness, color)
  }
  function paragraph(s: string, w: number, size: number, color = ink, bold = false, family = sans) {
    const font = (bold ? '600 ' : '400 ') + size + 'px ' + family
    const leading = Math.ceil(size * 1.42)
    const lines: string[] = []
    let current = ''
    ctx.font = font
    function append(part: string) {
      if (current && ctx.measureText(current + part).width > w) {
        lines.push(current.trimEnd())
        current = ''
      }
      current += current ? part : part.trimStart()
    }
    for (const word of s.match(/[A-Za-z0-9][\w.@%:\/+\-]*|./gu) || []) {
      if (ctx.measureText(word).width > w) Array.from(word).forEach(append)
      else append(word)
    }
    if (current) lines.push(current)
    return {
      height: lines.length * leading,
      draw(x: number, y: number, align: CanvasTextAlign = 'left') {
        paint.push(() => {
          ctx.font = font
          ctx.textAlign = align
          ctx.textBaseline = 'middle'
          ctx.fillStyle = color
          lines.forEach((l,i) => ctx.fillText(l, x, y + leading * (i + 0.5)))
        })
      }
    }
  }

  let y = 47
  function caption(s: string, size: number, color: string, bold = false) {
    const p = paragraph(s, span, size, color, bold, bold ? serif : sans)
    p.draw(pad, y)
    y += p.height + 8
  }
  caption(fig.title, 47, ink, true)
  if (fig.subtitle) caption(fig.subtitle, 30, muted)
  y += 28

  function flow(rows: Row[], color: string) {
    const gap = 60, w = (span - gap * (rows.length - 1)) / rows.length
    if (rows.length > 4) return annotations(rows, color, true)
    const labels = rows.map(([name, detail]) => ({
      name: paragraph(name, w - 36, 35, color, true),
      detail: paragraph(detail, w - 36, 29, muted)
    }))
    const h = Math.max(132, ...labels.map(l => l.name.height + l.detail.height + 68))
    if (h > 300) return annotations(rows, color, true)
    const mid = y + h / 2
    labels.forEach((l,i) => {
      const x = pad + i * (w + gap)
      box(x, y, w, h, color)
      box(x+2, y+2, w-4, h-4, color === teal ? '#f2f7f5' : '#fcf6f0')
      const start = mid - (l.name.height + l.detail.height + (l.detail.height ? 10 : 0)) / 2
      l.name.draw(x + w/2, start, 'center')
      l.detail.draw(x + w/2, start + l.name.height + 10, 'center')
      if (i) {
        line(x-gap, mid-1.5, gap-9, muted, 3)
        paint.push(() => {
          ctx.fillStyle = muted
          ctx.beginPath()
          ctx.moveTo(x-2,mid)
          ctx.lineTo(x-17,mid-9)
          ctx.lineTo(x-17,mid+9)
          ctx.fill()
        })
      }
    })
    y += h
  }

  function annotations(rows: Row[], color: string, linked = false) {
    line(pad,y,span,ink,3)
    rows.forEach(([name, detail],i) => {
      const top = y + 21
      const heading = paragraph(name, span - 90, 34, ink, true)
      const body = paragraph(detail, span - 90, 31, muted)
      if (linked) {
        if (i) box(pad+25,y,3,top+24-y,color)
        if (i < rows.length-1) box(pad+25,top+24,3,heading.height+body.height+28,color)
      }
      box(pad,top,54,50,color)
      paragraph(linked ? String(i+1) : String.fromCharCode(65+i),50,30,'white',true).draw(pad+27,top+3,'center')
      heading.draw(pad+88,top)
      body.draw(pad+88,top+heading.height+5)
      y = top + heading.height + body.height + 27
      if (i < rows.length-1) line(pad+88,y,span-88)
    })
    line(pad,y,span,ink,3)
  }

  function matrix(rows: Row[]) {
    const widths = [span * 0.24, span * 0.38, span * 0.38]
    line(pad,y,span,ink,4)
    rows.forEach((row,i) => {
      const cells = row.map((s,j) => paragraph(s,widths[j]-42,i ? 31 : 34,i ? ink : [muted,teal,rust][j],!i || !j))
      const h = Math.max(...cells.map(c => c.height)) + 48
      let x = pad
      cells.forEach((c,j) => {
        c.draw(x+20,y+(h-c.height)/2)
        if (!i) line(x+20,y+h-4,widths[j]-42,[muted,teal,rust][j],4)
        x += widths[j]
      })
      y += h
      if (i) line(pad,y,span)
    })
    line(pad,y,span,ink,4)
  }

  function bars(rows: Row[]) {
    const scale = barScale(rows,note)
    if (!scale) return annotations(rows,slate)
    const origin = pad + 410, track = span - 700
    const top = y
    rows.forEach(([label, value],i) => {
      const name = paragraph(label,378,32,ink,true)
      const number = paragraph(value,262,33,slate,true)
      const h = Math.max(name.height,number.height) + 48
      name.draw(pad,y+(h-name.height)/2)
      number.draw(width-pad,y+(h-number.height)/2,'right')
      box(origin,y+h/2-17,track,34,'#e9eef1')
      box(origin,y+h/2-17,track*scale[i],34,slate)
      y += h
    })
    box(origin-2,top,2,y-top,ink)
  }

  fig.sections.forEach(({heading,rows},i) => {
    if (i) y += 49
    const color = i % 2 ? rust : teal
    if (heading) {
      const label = paragraph(heading,span,32,color,true)
      label.draw(pad,y)
      y += label.height + 16
    }
    if (fig.kind === '对照') matrix(rows)
    else if (fig.kind === '条形') bars(rows)
    else if (fig.kind === '标注') annotations(rows,slate)
    else flow(rows,color)
  })
  if (fig.note) {
    y += 28
    caption(fig.note, 27, muted)
  }
  if (y > 4400) return ''
  canvas.height = Math.ceil(y) + 53
  ctx.fillStyle = '#fffffd'
  ctx.fillRect(0,0,width,canvas.height)
  ctx.strokeStyle = '#d6dad6'
  ctx.lineWidth = 2
  ctx.strokeRect(1,1,width-2,canvas.height-2)
  paint.forEach(draw => draw())
  return canvas.toDataURL('image/png')
}
