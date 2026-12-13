import {resultMedia} from '../search'
import type {SearchRun} from '../../shared-types'
import type Database from 'better-sqlite3'
import { gzipSync, gunzipSync } from 'node:zlib'
import fs from 'node:fs'
import type { ArchiveFilter, ArchiveRow } from '../../shared-types'

export interface Trace {
  provider: string
  kind: string
  project?: string
  conversation?: string
  batch?: string
}

// Preserve token counts, but never persist credentials, cookies or signed query values.
export function scrub(raw: string, secret = '') {
  const text = secret ? raw.split(secret).join('[redacted]') : raw
  return text
    .replace(
      /("(?:api[_-]?key|password|passwd|access[_-]?token|refresh[_-]?token|id_token|token|authorization|cookie|set-cookie|secret|session[_-]?id|csrf)"\s*:\s*)"(?:\\.|[^"\\])*"/gi,
      '$1"[redacted]"',
    )
    .replace(
      /([?&](?:key|token|access_token|signature|sig|x-amz-signature|api_key)=)[^&"\s]+/gi,
      '$1[redacted]',
    )
    .replace(/(?:Bearer\s+|(?:tvly-|sk-))[a-zA-Z0-9._~+\/=-]{8,}/gi, '[redacted]')
    .replace(/((?:cookie|authorization|x-api-key|set-cookie)\s*:\s*)[^\r\n"]+/gi, '$1[redacted]')
}

function pack(value: unknown, secret = '') {
  const cleaned = JSON.stringify(value, (k, v) => {
    if (
      /^(key|api[_-]?key|authorization|cookie|password|passwd|set-cookie|token|access[_-]?token|refresh[_-]?token|id_token|secret|session[_-]?id|csrf|sig|signature|x-amz-signature)$/i.test(
        k,
      )
    )
      return '[redacted]'
    return typeof v === 'string' ? scrub(v, secret) : v
  })
  return gzipSync(cleaned ?? 'null', { level: 1 })
}
function unpack(data: Buffer | null) {
  return data ? JSON.parse(gunzipSync(data).toString()) : null
}

export class Archive {
  constructor(private sql: Database.Database) {
    sql.exec(`CREATE TABLE IF NOT EXISTS activity (
      id INTEGER PRIMARY KEY, project TEXT REFERENCES projects(id) ON DELETE CASCADE,
      brand TEXT, industry TEXT, provider TEXT NOT NULL, kind TEXT NOT NULL,
      batch TEXT, conversation TEXT, started TEXT, elapsed INTEGER, status TEXT,
      input BLOB NOT NULL, output BLOB);
      CREATE INDEX IF NOT EXISTS activity_project ON activity(project,id);
      CREATE INDEX IF NOT EXISTS activity_conversation ON activity(conversation);
      UPDATE activity SET status='中断' WHERE status='执行中';`)
  }

  begin(meta: Trace, input: unknown, secret = '', started = new Date().toISOString()) {
    const row = this.sql
      .prepare('SELECT name,prompt_gen_ctx_json FROM projects WHERE id=?')
      .get(meta.project || '') as { name: string; prompt_gen_ctx_json: string } | undefined
    let industry = ''
    try {
      industry = JSON.parse(row?.prompt_gen_ctx_json || '{}').industry || ''
    } catch {}
    const result = this.sql
      .prepare(
        `INSERT INTO activity
      (project,brand,industry,provider,kind,batch,conversation,started,status,input)
      VALUES (?,?,?,?,?,?,?,?,'执行中',?)`,
      )
      .run(
        meta.project || null,
        row?.name || '',
        industry,
        meta.provider,
        meta.kind,
        meta.batch || null,
        meta.conversation || null,
        started,
        pack(input, secret),
      )
    const start = Date.now()
    return (status: string, output: unknown, conversation?: string) => {
      if (!this.sql.open) return
      this.sql
        .prepare(
          `UPDATE activity SET status=?,elapsed=?,output=?,conversation=COALESCE(?,conversation)
        WHERE id=? AND started=?`,
        )
        .run(
          status,
          Date.now() - start,
          pack(output, secret),
          conversation || null,
          result.lastInsertRowid,
          started,
        )
    }
  }

  private where(f: ArchiveFilter) {
    const pairs = [
      ['project', f.project],
      ['provider', f.provider],
      ['kind', f.kind],
      ["date(started,'localtime')", f.day],
    ].filter((x) => x[1])
    return {
      clause: pairs.length ? ' WHERE ' + pairs.map((x) => x[0] + '=?').join(' AND ') : '',
      args: pairs.map((x) => x[1]),
    }
  }
  list(f: ArchiveFilter) {
    const { clause, args } = this.where(f)
    const total = (this.sql.prepare('SELECT count(*) n FROM activity' + clause).get(...args) as { n: number })
      .n
    const rows = this.sql
      .prepare(
        `SELECT id,project,brand,industry,provider,kind,started,elapsed,status,
      length(input)+coalesce(length(output),0) bytes FROM activity` +
          clause +
          ' ORDER BY id DESC LIMIT 20 OFFSET ?',
      )
      .all(...args, Math.max(0, (f.page || 1) - 1) * 20) as ArchiveRow[]
    const providers = this.sql
      .prepare('SELECT DISTINCT provider FROM activity ORDER BY provider')
      .pluck()
      .all() as string[]
    const kinds = this.sql
      .prepare('SELECT DISTINCT kind FROM activity ORDER BY kind')
      .pluck()
      .all() as string[]
    return { rows, total, providers, kinds }
  }
  detail(id: number): (Record<string,any> & {input:any;output:any}) | null {
    const r = this.sql.prepare('SELECT * FROM activity WHERE id=?').get(id) as Record<string, any> | undefined
    if (!r) return null
    return { ...r, input: unpack(r.input), output: unpack(r.output) }
  }
  searchRun(id:number):SearchRun|undefined{
    const row=this.detail(id)
    const run=row?.output as SearchRun|undefined
    if(run?.engine!=='baidu'||run.error||!run.hits?.length||run.hits.some(h=>h.media))return run
    // Older normalized results lacked media labels. Only join the corresponding original request.
    const raw=this.detail(id+1)
    if(raw?.project===row?.project && raw?.provider==='baidu' && raw?.kind==='网页搜索' &&
       raw.input?.body?.messages?.[0]?.content===run.query){
      const refs=raw.output?.body?.references
      if(Array.isArray(refs))run.hits.forEach((h,i)=>{if(h.url===refs[i]?.url)h.media=resultMedia(h.url,refs[i].type)})
    }
    return run
  }
  export(file: string, filter: ArchiveFilter) {
    const { clause, args } = this.where(filter)
    const fd = fs.openSync(file, 'w', 0o600)
    let count = 0
    try {
      for (const row of this.sql
        .prepare('SELECT id FROM activity' + clause + ' ORDER BY id')
        .iterate(...args) as Iterable<{ id: number }>) {
        fs.writeFileSync(fd, JSON.stringify(this.detail(row.id)) + '\n')
        count++
      }
    } finally {
      fs.closeSync(fd)
    }
    return count
  }
}
