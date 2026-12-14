import type { PromptGenContext, SearchRun } from './shared-types'
export type Feature = 'matrix' | 'review' | 'search'
export type Selection =
  | ({ feature: 'matrix' } & PromptGenContext)
  | { feature: 'review'; ids: string[] }
  | { feature: 'search'; query: string }
export interface Service {
  enabled: boolean
  provider: string
  model: string
  points: number
  priceVersion: string
  fields: string[]
}
export interface Balance {
  available: number
  retained: number
  reserved: number
  buckets: { kind: string; available: number; retained: number; reserved: number }[]
  services: Record<Feature, Service>
}
export interface Receipt {
  requestId: string
  feature: Feature
  provider: string
  model: string
  points: number
  created: string
  state: 'reserved' | 'unknown' | 'released' | 'settled' | 'rejected' | 'expired'
}
export type HostedResult = Receipt & {
  prompts?: { text: string; intent: string; stage: string; persona: string }[]
  run?: SearchRun
  message?: string
}
export interface HostedPreview {
  feature: Feature
  service: Service
  email: string
  items: { token: string; input: Record<string, unknown> }[]
}
export type HostedCommand = { projectId: string } & (
  | { type: 'balance' | 'history' }
  | { type: 'preview'; selection: Selection }
  | { type: 'confirm'; token: string; maxPoints: number }
  | { type: 'lookup'; requestId: string }
)
export type HostedResponse<T extends HostedCommand> = T extends { type: 'balance' }
  ? Balance
  : T extends { type: 'history' }
    ? Receipt[]
    : T extends { type: 'preview' }
      ? HostedPreview
      : HostedResult
