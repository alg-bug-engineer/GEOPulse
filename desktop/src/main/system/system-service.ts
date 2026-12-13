import { app } from 'electron'
import { execFileSync } from 'child_process'
import crypto from 'crypto'
import os from 'os'
import defaultRules from '../../../../shared/adapters/default-rules.json'
import type { VaultDatabase } from '../db/database'
import type { AdapterRuleMeta, ReportSettings, SystemStatusView } from '../../shared-types'

const SALT = 'GEOPulse-macOS-arm64-2026'

export class SystemService {
  private readonly db: VaultDatabase
  private readonly machineId: string
  private readonly deviceName: string
  private readonly osDesc: string

  constructor(db: VaultDatabase) {
    this.db = db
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

  getAdapterRulesMeta(): AdapterRuleMeta {
    const custom = this.db.getKv<{ version?: string; platforms?: Record<string, unknown> } | null>(
      'adapter_rules',
      null
    )
    if (custom?.platforms) {
      return {
        version: custom.version || '自定义规则',
        isCustom: true,
        platformCount: Object.keys(custom.platforms).length
      }
    }
    return {
      version: defaultRules.version,
      isCustom: false,
      platformCount: Object.keys(defaultRules.platforms).length
    }
  }

  importAdapterRules(rawJson: string): AdapterRuleMeta {
    const parsed = JSON.parse(rawJson) as { version?: string; platforms?: Record<string, unknown> }
    if (!parsed || typeof parsed !== 'object' || !parsed.platforms || typeof parsed.platforms !== 'object') {
      throw new Error('规则 JSON 缺少 platforms 对象字段')
    }
    const entries = Object.entries(parsed.platforms)
    if (entries.length === 0) {
      throw new Error('规则 JSON 中的 platforms 为空')
    }
    for (const [k, v] of entries) {
      const rule = v as Record<string, unknown>
      if (!rule?.url || !Array.isArray(rule?.inputSelectors)) {
        throw new Error(`平台「${k}」规则缺少必要字段 (url / inputSelectors)`)
      }
    }
    this.db.setKv('adapter_rules', {
      version: parsed.version || `custom-${new Date().toISOString().slice(0, 10)}`,
      platforms: parsed.platforms
    })
    return this.getAdapterRulesMeta()
  }

  resetAdapterRules(): AdapterRuleMeta {
    this.db.db.prepare('DELETE FROM app_kv WHERE key = ?').run('adapter_rules')
    return this.getAdapterRulesMeta()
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
