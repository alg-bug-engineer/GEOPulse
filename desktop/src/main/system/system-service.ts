import { app } from 'electron'
import { execFileSync } from 'child_process'
import crypto from 'crypto'
import os from 'os'
import { Adapters } from './adapters'
import type { VaultDatabase } from '../db/database'
import type { AdapterRuleMeta, ReportSettings, SystemStatusView } from '../../shared-types'

const SALT = 'GEOPulse-macOS-arm64-2026'

export class SystemService {
  private readonly db: VaultDatabase
  readonly adapters: Adapters
  private readonly machineId: string
  private readonly deviceName: string
  private readonly osDesc: string

  constructor(db: VaultDatabase) {
    this.db = db
    this.adapters = new Adapters(db)
    this.machineId = this.computeMachineId()
    this.deviceName = os.hostname().replace(/\.local$/, '') || 'Mac Apple Silicon'
    this.osDesc = `macOS ${os.release()} (${os.arch()})`
  }

  private computeMachineId(): string {
    let rawUuid = ''
    try {
      const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], {
        encoding: 'utf8',
        timeout: 2500
      })
      const m = out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/)
      if (m?.[1]) rawUuid = m[1]
    } catch {
      rawUuid = ''
    }
    if (!rawUuid) {
      rawUuid = `${os.hostname()}-${os.arch()}-${os.platform()}`
    }
    const hex = crypto.createHash('sha256').update(`${SALT}:${rawUuid}`).digest('hex').toUpperCase()
    return `MAC-${os.arch().toUpperCase()}-${hex.slice(0, 4)}-${hex.slice(4, 8)}`
  }

  getReportSettings(): ReportSettings {
    return this.db.getKv<ReportSettings>('report_settings', {
      defaultOrgName: '',
      defaultHideWatermark: true
    })
  }

  saveReportSettings(patch: Partial<ReportSettings>): ReportSettings {
    const cur = this.getReportSettings()
    const next: ReportSettings = {
      defaultOrgName: patch.defaultOrgName !== undefined ? patch.defaultOrgName.trim() : cur.defaultOrgName,
      defaultHideWatermark:
        patch.defaultHideWatermark !== undefined ? Boolean(patch.defaultHideWatermark) : cur.defaultHideWatermark
    }
    this.db.setKv('report_settings', next)
    return next
  }

  getAdapterRulesMeta(): AdapterRuleMeta { return this.adapters.meta() }

  importAdapterRules(rawJson: string): AdapterRuleMeta { return this.adapters.manual(rawJson) }

  resetAdapterRules(): AdapterRuleMeta { return this.adapters.reset() }

  diagnostics() {
    const {appVersion,osDesc,arch,dbSizeMb,adapterRules} = this.getStatus()
    // Aggregate only local enums. Never copy arbitrary error text, paths, IDs or page content.
    const counts = this.db.db.prepare("SELECT status,COUNT(*) count FROM patrol_tasks GROUP BY status").all()
    const failures = this.db.db.prepare(`SELECT CASE WHEN error_code IN
      ('LOGIN_REQUIRED','CAPTCHA_REQUIRED','INTERRUPTED','INPUT_UNAVAILABLE','INCOMPLETE_ANSWER','RESPONSE_TIMEOUT','SUBMISSION_UNCONFIRMED')
      THEN error_code ELSE 'OTHER' END code, COUNT(*) count FROM patrol_tasks WHERE error_code IS NOT NULL GROUP BY 1`).all()
    return {appVersion,osDesc,arch,dbSizeMb,rules:adapterRules.platforms,source:adapterRules.source,
      databaseVersion:this.db.db.pragma('user_version',{simple:true}),counts,failures}
  }

  getStatus(): SystemStatusView {
    const stats = this.db.getDbStats()
    let appVersion = '1.0.0'
    try {
      appVersion = app.getVersion() || '1.0.0'
    } catch {
      // ignore in headless test
    }
    return {
      appVersion,
      osDesc: this.osDesc,
      arch: os.arch(),
      machineId: this.machineId,
      deviceName: this.deviceName,
      dbPath: stats.dbPath,
      dbSizeMb: stats.dbSizeMb,
      reportSettings: this.getReportSettings(),
      adapterRules: this.getAdapterRulesMeta(),
      hasLegacySeedData: this.db.hasLegacySeedData()
    }
  }
}
