import { net } from 'electron'
import type { VaultDatabase } from './db/database'
import type { Trace } from './db/archive'

export async function tracedRequest(db: VaultDatabase, meta: Trace, url: string, init: RequestInit) {
  const secret = new Headers(init.headers).get('Authorization')?.replace(/^Bearer /i, '') || ''
  const target = new URL(url)
  const finish = db.archive.begin(
    meta,
    {
      url: target.origin + target.pathname,
      query: Object.fromEntries(target.searchParams),
      method: init.method || 'GET',
      body: init.body ? JSON.parse(String(init.body)) : null,
    },
    secret,
  )
  try {
    const res = await net.fetch(url, { ...init, credentials: 'omit', redirect: 'error' })
    const text = await res.text()
    let body: unknown = text
    try {
      body = JSON.parse(text)
    } catch {}
    finish('HTTP ' + res.status, { status: res.status, requestId: res.headers.get('x-request-id'), body })
    return new Response([204, 205, 304].includes(res.status) ? null : text, { status: res.status })
  } catch (err) {
    finish('请求异常', { error: String(err), timeout: init.signal?.aborted })
    throw err
  }
}
