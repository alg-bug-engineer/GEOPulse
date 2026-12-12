import type { GeopulseApi } from './index'

declare global {
  interface Window {
    geopulse: GeopulseApi
  }
}

export {}
