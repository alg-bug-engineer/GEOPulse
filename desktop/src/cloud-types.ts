// Renderer-visible summaries only. Neither the device token nor the browser
// exchange secret crosses the preload boundary.
export interface CloudScope {
  answers: boolean
  citations: boolean
  publications: boolean
  searches: boolean
}

export type CloudCommand = { projectId?: string } & (
  | { type: 'state' | 'refresh' | 'browser' | 'exchange' | 'logout' | 'retry' | 'unbind' }
  | { type: 'code'; email: string }
  | { type: 'login'; email: string; code: string }
  | { type: 'bind'; brandId?: number; scope: CloudScope } // omit brandId to create a new cloud brand
  | { type: 'upload'; batchIds: string[]; scope?: CloudScope; evidenceIds?: string[] } // conversation IDs
  | { type: 'discard' | 'resolve' | 'deleteRun'; batchId: string }
  | { type: 'exportFrozen'; batchId: string; version?: number; baseline?: { batchId: string; version: number } }
  | { type: 'workspace'; batchId?: string }
)

export interface CloudRun {
  batchId: string
  runId: string
  version: number
  frozenVersions: number[]
  state: 'pending' | 'sending' | 'conflict' | 'error' | 'synced' | 'deleted'
  message: string
  syncedAt?: string
  changed: boolean
  scope: CloudScope
}

export interface CloudState {
  account?: {
    id: number
    email: string
    workspaceId: string
    plan: string
    expiresAt: number | null // epoch seconds
    credits: number
    balance?: { available: number; retained: number; reserved: number }
    canSync: boolean
    cancelAtPeriodEnd?: boolean
  }
  browserPending: boolean
  browserCode?: string
  offline: boolean
  message: string
  brands: { id: number; name: string }[]
  binding?: { brandId: number; name: string; scope: CloudScope }
  runs: CloudRun[]
}
