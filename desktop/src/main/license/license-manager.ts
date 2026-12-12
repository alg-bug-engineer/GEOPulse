import { execFileSync } from 'child_process'
import crypto from 'crypto'
import os from 'os'
import type { VaultDatabase } from '../db/database'
import type { DeviceSeat, LicenseStatusView } from '../../shared-types'

interface StoredLicense {
  key: string
  tier: string
  maxDevices: number
  whiteLabel: boolean
  updatesUntil: string
  verifyStatus: 'valid' | 'blocked_piracy'
  devices: DeviceSeat[]
}

const SALT = 'GEOPulse-macOS-arm64-LocalTeam-2026'

export class LicenseManager {
  private readonly db: VaultDatabase
  private readonly machineId: string
  private readonly deviceName: string
  private readonly osDesc: string

  constructor(db: VaultDatabase) {
    this.db = db
    this.machineId = this.computeMachineId()
    this.deviceName = os.hostname().replace(/\.local$/, '') || 'Mac Apple Silicon'
    this.osDesc = `macOS ${os.release()} arm64（IOPlatformUUID）`
    this.ensureInitialized()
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
    return `MAC-ARM64-${hex.slice(0, 4)}-${hex.slice(4, 8)}`
  }

  private ensureInitialized(): StoredLicense {
    const existing = this.db.getKv<StoredLicense | null>('license_cert', null)
    if (existing && existing.key) {
      // Ensure current Mac is marked isCurrent accurately
      const devices = (existing.devices || []).map((d) => ({
        ...d,
        isCurrent: d.machineId === this.machineId
      }))
      if (devices.length === 0) {
        devices.push({
          id: 'dev_01',
          os: 'macOS arm64',
          name: this.deviceName,
          machineId: this.machineId,
          boundAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
          isCurrent: true
        })
      }
      const normalized = { ...existing, devices }
      this.db.setKv('license_cert', normalized)
      return normalized
    }

    const initial: StoredLicense = {
      key: 'GP-TEAM-MAC1-2026-ARM64',
      tier: '团队白标买断版（Apple Silicon 自用 · 3 台设备）',
      maxDevices: 3,
      whiteLabel: true,
      updatesUntil: '2027-12-31',
      verifyStatus: 'valid',
      devices: [
        {
          id: 'dev_01',
          os: 'macOS arm64',
          name: this.deviceName,
          machineId: this.machineId,
          boundAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
          isCurrent: true
        }
      ]
    }
    this.db.setKv('license_cert', initial)
    return initial
  }

  getStatus(): LicenseStatusView {
    const stored = this.ensureInitialized()
    const stats = this.db.getDbStats()
    return {
      key: stored.key,
      tier: stored.tier,
      maxDevices: stored.maxDevices,
      whiteLabel: stored.whiteLabel,
      updatesUntil: stored.updatesUntil,
      currentOs: this.osDesc,
      machineId: this.machineId,
      verifyStatus: stored.verifyStatus,
      devices: stored.devices,
      dbPath: stats.dbPath,
      dbSizeMb: stats.dbSizeMb
    }
  }

  isExecutionAllowed(): boolean {
    const stored = this.ensureInitialized()
    return stored.verifyStatus === 'valid'
  }

  activate(rawKey: string): LicenseStatusView {
    const key = String(rawKey || '').trim().toUpperCase()
    if (key.length < 8) {
      throw new Error('请输入有效的授权码（不少于 8 位）')
    }
    const stored = this.ensureInitialized()
    const isSolo = key.includes('SOLO')
    const maxDevices = isSolo ? 1 : 3
    const whiteLabel = !isSolo
    const tier = isSolo
      ? '个人买断版（Apple Silicon · 1 台设备）'
      : '团队白标买断版（Apple Silicon 自用 · 3 台设备）'

    const hasCurrent = stored.devices.some((d) => d.machineId === this.machineId)
    const devices = [...stored.devices]
    if (!hasCurrent) {
      if (devices.length >= maxDevices) {
        throw new Error(`设备席位已满（${devices.length}/${maxDevices}），请先解绑旧设备`)
      }
      devices.push({
        id: `dev_${Date.now()}`,
        os: 'macOS arm64',
        name: this.deviceName,
        machineId: this.machineId,
        boundAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
        isCurrent: true
      })
    }

    const updated: StoredLicense = {
      ...stored,
      key,
      tier,
      maxDevices,
      whiteLabel,
      verifyStatus: 'valid',
      devices
    }
    this.db.setKv('license_cert', updated)
    return this.getStatus()
  }

  unbindDevice(deviceId: string): LicenseStatusView {
    const stored = this.ensureInitialized()
    const target = stored.devices.find((d) => d.id === deviceId)
    if (target?.isCurrent) {
      throw new Error('无法直接解绑当前正在使用的本机设备')
    }
    const updated: StoredLicense = {
      ...stored,
      devices: stored.devices.filter((d) => d.id !== deviceId)
    }
    this.db.setKv('license_cert', updated)
    return this.getStatus()
  }

  togglePiracySimulation(): LicenseStatusView {
    const stored = this.ensureInitialized()
    const nextStatus = stored.verifyStatus === 'valid' ? 'blocked_piracy' : 'valid'
    this.db.setKv('license_cert', { ...stored, verifyStatus: nextStatus })
    return this.getStatus()
  }
}
