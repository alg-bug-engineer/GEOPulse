// Exposed to the renderer. URLs, filesystem paths and feed credentials stay in main.
export interface AppUpdateStatus {
  revision: number
  phase:
    | 'disabled'
    | 'idle'
    | 'checking'
    | 'downloading'
    | 'ready'
    | 'current'
    | 'installing'
    | 'opened'
    | 'failed'
  currentVersion: string
  version?: string
  notes?: string
  checkedAt?: number
  received?: number
  size?: number
  message?: string
  mode?: 'dmg' | 'native'
}
