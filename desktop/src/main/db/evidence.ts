import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import type { CitationItem, Conversation, Project } from '../../shared-types'
import { normalizeCitationUrl } from '../../../../shared/parsers/citation-normalizer.js'
import { citationEvidence } from '../../../../shared/metrics/four-dim-scorer.js'

export function backupBeforeUpgrade(sql: Database.Database, file: string, version=0) {
  if (!sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='projects'").get()) return
  const dir = path.join(path.dirname(file), 'backups')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const dest = path.join(dir, (version===0 ? 'pre-patrol-' : 'pre-cloud-') + randomUUID() + '.sqlite')
  // VACUUM INTO includes committed WAL frames. Copying the .sqlite file alone would lose them.
  sql.prepare('VACUUM INTO ?').run(dest)
  fs.chmodSync(dest, 0o600)
  const copy = new Database(dest, { readonly: true, fileMustExist: true })
  try {
    if (copy.pragma('quick_check', { simple: true }) !== 'ok' ||
        copy.pragma('user_version',{simple:true}) !== version) throw Error('升级备份完整性检查失败')
    const tables = sql
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .pluck()
      .all() as string[]
    for (const table of tables) {
      const count = 'SELECT COUNT(*) FROM "' + table.replaceAll('"', '""') + '"'
      if (sql.prepare(count).pluck().get() !== copy.prepare(count).pluck().get())
        throw Error('升级备份记录数不一致')
    }
  } finally {
    copy.close()
  }
}

type Input = Omit<Conversation, 'accountName' | 'citations'>
interface Evidence {
  id: number
  revision: number
  digest: string
}

interface Snapshot {
  prompt: string
  answer: string
  sources: CitationItem[]
}

// Keep the effective answer in the existing v1 fields. Only earlier versions
// need another copy of the text and sources. IDs are local to each vault.
interface BundleRevision {
  revision: number
  digest: string
  createdAt: string
  snapshot?: Snapshot
  assessments: { source: string; revision: number; createdAt: string; result: Partial<Conversation> }[]
}

const machineFields = [
  'mentioned', 'misidentified', 'recommended', 'citedBrand', 'recommendRank', 'competitorsFound',
  'lossReason', 'entityTags', 'assessmentSource', 'assessmentVersion', 'fallbackReason', 'needsReview'
]
const assessmentFields = new Map([
  ['legacy', machineFields], ['model', machineFields], ['rule', machineFields],
  ['human', ['mentioned', 'misidentified', 'recommended', 'recommendRank', 'humanAudited', 'auditNote']],
  ['note', ['auditNote']], ['revoke', ['humanAudited']]
])
const invalidHistory = () => Error('项目包的证据或复核历史不完整，已取消导入')

export function digestOf(row: Input, sources: Omit<CitationItem, 'id'>[]) {
  const links = sources
    .map((s) =>
      JSON.stringify([
        normalizeCitationUrl(s.url)?.url || s.url,
        s.citeType,
        s.title || '',
        s.domain,
        !!s.mentionsBrand,
        [...(s.mentionsComp || [])].sort()
      ])
    )
    .sort()
  return createHash('sha256')
    .update(JSON.stringify([row.promptText, row.answerMarkdown, links]))
    .digest('hex')
}

export class EvidenceStore {
  constructor(
    private sql: Database.Database,
    private projectFor: (conversation: Conversation) => Project | null
  ) {}

  latest(id: string) {
    return this.sql
      .prepare(
        'SELECT id,revision,digest FROM evidence_revisions WHERE conversation_id=? ORDER BY revision DESC LIMIT 1'
      )
      .get(id) as Evidence | undefined
  }

  append(evidence: number, source: string, result: Partial<Conversation>) {
    this.sql
      .prepare(
        `INSERT INTO assessment_revisions(evidence_id,source,revision,result_json,created_at)
      SELECT ?,?,COALESCE(MAX(revision),0)+1,?,? FROM assessment_revisions WHERE evidence_id=? AND source=?`
      )
      .run(evidence, source, JSON.stringify(result), new Date().toISOString(), evidence, source)
  }

  history(id: string): BundleRevision[] {
    const rows = this.sql
      .prepare(`SELECT id,revision,digest,created_at AS createdAt,evidence_json
        FROM evidence_revisions WHERE conversation_id=? ORDER BY revision`)
      .all(id) as (Evidence & { createdAt: string; evidence_json: string })[]
    const assessments = this.sql.prepare(`SELECT source,revision,created_at AS createdAt,result_json
      FROM assessment_revisions WHERE evidence_id=? ORDER BY id`)
    return rows.map((row, index) => ({
      revision: row.revision,
      digest: row.digest,
      createdAt: row.createdAt,
      ...(index < rows.length - 1 ? { snapshot: JSON.parse(row.evidence_json) } : {}),
      assessments: (assessments.all(row.id) as {
        source: string; revision: number; createdAt: string; result_json: string
      }[]).map(({result_json, ...item}) => ({...item, result: JSON.parse(result_json)}))
    }))
  }

  private insert(c: Conversation, revision: number, createdAt: string) {
    const sources = c.citations || []
    return Number(
      this.sql
        .prepare(
          `INSERT INTO evidence_revisions
      (conversation_id,revision,digest,evidence_json,created_at) VALUES (?,?,?,?,?)`
        )
        .run(
          c.id,
          revision,
          digestOf(c, sources),
          JSON.stringify({ prompt: c.promptText, answer: c.answerMarkdown, sources }),
          createdAt
        ).lastInsertRowid
    )
  }

  // Called only for a new conversation inside the project import transaction.
  // The normal citation writer allocates fresh IDs for each revision, leaving
  // just the current revision's links in the live citations table.
  restore(c: Conversation, history: unknown, replaceSources: (sources: CitationItem[]) => CitationItem[]) {
    if (!Array.isArray(history) || !history.length || history.length !== c.evidenceRevision)
      throw invalidHistory()
    const append = this.sql.prepare(`INSERT INTO assessment_revisions
      (evidence_id, source, revision, result_json, created_at) VALUES (?,?,?,?,?)`)
    for (const [index, row] of (history as BundleRevision[]).entries()) {
      const current = index === history.length - 1
      if (!row || row.revision !== index + 1 || typeof row.createdAt !== 'string' ||
          !Array.isArray(row.assessments) || !row.assessments.length) throw invalidHistory()
      const snapshot = current
        ? { prompt: c.promptText, answer: c.answerMarkdown, sources: c.citations || [] }
        : row.snapshot
      if (!snapshot || typeof snapshot.prompt !== 'string' || typeof snapshot.answer !== 'string' ||
          !Array.isArray(snapshot.sources) || (current && row.snapshot !== undefined)) throw invalidHistory()
      const copy = { ...c, promptText: snapshot.prompt, answerMarkdown: snapshot.answer,
        citations: replaceSources(snapshot.sources) }
      if (digestOf(copy, copy.citations) !== row.digest) throw invalidHistory()
      const evidence = this.insert(copy, row.revision, row.createdAt)
      const counters = new Map<string, number>()
      for (const item of row.assessments) {
        const fields = assessmentFields.get(item?.source)
        const next = (counters.get(item?.source) || 0) + 1
        // Machine results are projected onto a conversation on read. Never
        // accept package-controlled identifiers, answer text or foreign keys.
        if (!fields || item.revision !== next || typeof item.createdAt !== 'string' ||
            !item.result || typeof item.result !== 'object' || Array.isArray(item.result) ||
            Object.keys(item.result).some(key => !fields.includes(key)) ||
            (fields === machineFields && item.result.assessmentSource !== item.source)) throw invalidHistory()
        counters.set(item.source, next)
        append.run(evidence, item.source, next, JSON.stringify(item.result), item.createdAt)
      }
    }
  }

  record(c: Conversation, initial: Partial<Conversation>, legacy = false) {
    const revision = (this.latest(c.id)?.revision || 0) + 1
    const evidence = this.insert(c, revision, new Date().toISOString())
    if (revision === 1 && c.humanAudited) {
      this.append(evidence, 'human', this.human(c))
      if (!initial.machineAssessment) return
    }
    if (revision === 1 && c.auditNote && !c.humanAudited) this.append(evidence, 'note', { auditNote: c.auditNote })
    const data = c.humanAudited ? initial.machineAssessment! : initial
    this.machine(
      c,
      evidence,
      { ...data, assessmentSource: legacy ? 'legacy' : data.assessmentSource },
      revision > 1
    )
  }

  human(c: Conversation) {
    const { mentioned, recommended, misidentified, recommendRank, auditNote } = c
    return { mentioned, recommended, misidentified, recommendRank, auditNote, humanAudited: true }
  }

  pastNotes(id: string, current: number) {
    return this.sql
      .prepare(
        `SELECT e.revision, a.created_at AS createdAt, json_extract(a.result_json,'$.auditNote') AS note
      FROM assessment_revisions a JOIN evidence_revisions e ON a.evidence_id=e.id
      WHERE e.conversation_id=? AND e.id<>? AND a.source IN ('human','note')
        AND length(json_extract(a.result_json,'$.auditNote'))>0 ORDER BY a.id DESC`
      )
      .all(id, current) as { revision: number; createdAt: string; note: string }[]
  }

  automatic(evidence: number) {
    const json = this.sql
      .prepare(
        `SELECT result_json FROM assessment_revisions WHERE evidence_id=?
      AND source IN ('model','rule','legacy') ORDER BY id DESC LIMIT 1`
      )
      .pluck()
      .get(evidence) as string | undefined
    return json ? (JSON.parse(json) as Conversation['machineAssessment']) : undefined
  }

  machine(c: Conversation, evidence: number, input: Partial<Conversation>, replaced = false) {
    const source =
      input.assessmentSource === 'model' || input.assessmentSource === 'legacy' ? input.assessmentSource : 'rule'
    const mentioned = !!input.mentioned
    const misidentified = !!input.misidentified
    const recommended = !!(input.recommended && mentioned && !misidentified)
    const citedBrand = !!(input.citedBrand && citationEvidence(this.projectFor(c), c.citations).citedBrand)
    const result = {
      mentioned,
      misidentified,
      recommended,
      citedBrand,
      recommendRank: mentioned && !misidentified ? input.recommendRank || 0 : 0,
      competitorsFound: input.competitorsFound || [],
      lossReason: input.lossReason || '',
      entityTags: input.entityTags || { positive: [], negative: [] },
      assessmentSource: source,
      assessmentVersion: input.assessmentVersion || (source === 'rule' ? 'rule-v1' : source),
      fallbackReason: input.fallbackReason || '',
      needsReview: !!(
        replaced ||
        input.needsReview ||
        (input.recommended && !recommended) ||
        (input.citedBrand && !citedBrand)
      )
    } satisfies Partial<Conversation>
    this.append(evidence, source, result)
  }

  decorate(c: Conversation, brand: Project | null) {
    const ev = this.latest(c.id)
    if (!ev) return
    c.evidenceId = ev.id
    c.evidenceRevision = ev.revision
    const machine = this.automatic(ev.id)
    const human = c.humanAudited ? this.human(c) : null
    if (machine) {
      Object.assign(c, machine)
      c.machineAssessment = machine
    }
    if (human) {
      Object.assign(c, human)
      c.assessmentSource = 'human'
      c.needsReview = false
      c.lossReason = ''
      c.entityTags = { positive: [], negative: [] }
    } else if (ev.revision > 1) c.needsReview = true
    if (c.citations && brand) {
      const flags = citationEvidence(brand, c.citations)
      c.officialCitation = flags.official
      c.titleMatch = flags.titleMatch
      c.retrievedOfficial = flags.retrievedOfficial
      c.citedBrand = flags.citedBrand
      const match = (s: string) => !!s.trim() && c.promptText.toLowerCase().includes(s.trim().toLowerCase())
      c.namedPrompt = [brand.name, ...brand.aliases, ...brand.ownedDomains].some(match)
      c.competitorPrompt = brand.competitors.some(match)
    }
  }
}
