import { ipcMain, dialog, safeStorage } from 'electron'
import type { ArchiveFilter, SearchEngine, SearchRun } from '../../shared-types'
import type { VaultDatabase } from '../db/database'
import { endpoints, searchPayload, parseHits } from '../search'
import { tracedRequest } from '../traced-request'

function keyed(engine: string): engine is keyof typeof endpoints {
  return Object.hasOwn(endpoints, engine)
}

export function registerDiscovery(db: VaultDatabase) {
  const keyName = (id: string) => 'web_search_' + id
  const configured = () => Object.keys(endpoints).filter((id) => !!db.getKv(keyName(id), ''))
  ipcMain.handle('search:configured', configured)
  ipcMain.handle('search:key', (_, engine: string, key: string) => {
    if (!keyed(engine)) throw Error('未知搜索服务')
    if (key && !safeStorage.isEncryptionAvailable()) throw Error('系统安全存储不可用，请先解锁钥匙串')
    db.setKv(keyName(engine), key.trim() ? safeStorage.encryptString(key.trim()).toString('base64') : '')
    return configured()
  })
  ipcMain.handle(
    'search:run',
    async (_, id: string, engine: SearchEngine, term: string): Promise<SearchRun> => {
      const project = db.getProject(id)
      const query = term.trim()
      if (!project || !query || Array.from(query).length > 128) throw Error('请选择项目并输入 1–128 个字符')
      if (!keyed(engine) && engine !== 'wiki' && engine !== 'local') throw Error('未知搜索服务')
      const at = new Date().toISOString()
      const meta = { project: id, provider: engine, kind: '网页搜索' }
      const finish = db.archive.begin(
        { ...meta, kind: '搜索结论' },
        { query, brand: project.name, domains: project.ownedDomains, aliases: project.aliases },
      )
      try {
        if(engine==='tavily' && query.split(/\s+/).every(t=>/^site:/i.test(t))) throw Error('请先填写搜索词，例如 '+project.name+' '+query)
        let data
        if (engine === 'local') {
          const matches = db
            .listCitationsByProject(id)
            .filter(
              (c) =>
                c.citeType === 'cited' && (c.title + ' ' + c.url).toLowerCase().includes(query.toLowerCase()),
            )
          data = { results: Array.from(new Map(matches.map((c) => [c.url.split('#')[0], c])).values()) }
        } else {
          let response: Response
          if (engine === 'wiki') {
            const url =
              'https://zh.wikipedia.org/w/api.php?action=opensearch&format=json&limit=10&search=' +
              encodeURIComponent(query)
            response = await tracedRequest(db, meta, url, {
              signal: AbortSignal.timeout(20000),
              headers: { 'Api-User-Agent': 'BrandCiteLab/1.0 (https://brandcitelab.com)' },
            })
          } else {
            const enc = db.getKv(keyName(engine), '')
            if (!enc) throw Error('请先按接入指南保存搜索密钥')
            const key = safeStorage.decryptString(Buffer.from(enc, 'base64'))
            response = await tracedRequest(db, meta, endpoints[engine], {
              method: 'POST',
              signal: AbortSignal.timeout(30000),
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
              body: JSON.stringify(searchPayload(engine, query)),
            })
          }
          if (!response.ok)
            throw Error(
              'HTTP ' +
                response.status +
                ' · ' +
                ([401, 403].includes(response.status)
                  ? '检查密钥及搜索权限'
                  : [402, 429].includes(response.status)
                    ? '检查额度和请求频率'
                    : '服务暂不可用，请查看全局记录'),
            )
          data = await response.json()
        }
        const hits = parseHits(engine, data, project)
        const run = { at, engine, query, hits }
        finish('成功', run)
        return run
      } catch (err) {
        const reason = err instanceof Error ? err.message : ''
        const error = /^(HTTP |服务商|请先)/.test(reason)
          ? reason
          : '请求未完成，请检查网络、密钥和系统代理，在全局记录中查看详情'
        const run = { at, engine, query, hits: [], error }
        finish('失败', run)
        return run
      }
    },
  )
  ipcMain.handle('search:recent', (_, project: string) =>
    db.archive
      .list({ project, kind: '搜索结论' })
      .rows.map((r) => db.archive.searchRun(r.id))
      .filter(Boolean),
  )
  ipcMain.handle('archive:list', (_, filter: ArchiveFilter) => db.archive.list(filter))
  ipcMain.handle('archive:detail', (_, id: number) => db.archive.detail(id))
  ipcMain.handle('archive:export', async (_, filter: ArchiveFilter) => {
    const result = await dialog.showSaveDialog({
      title: '导出筛选范围内的全部记录',
      defaultPath: 'BrandCiteLab-activity.jsonl',
    })
    if (result.canceled || !result.filePath) return null
    return db.archive.export(result.filePath, filter)
  })
}
