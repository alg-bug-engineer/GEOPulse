import type { VaultDatabase } from '../db/database'
import type { PatrolEngine } from './patrol-engine'
import type { PatrolSchedule } from '../../shared-types'

export function dueToday(plan: PatrolSchedule, now: Date) {
  return (plan.weekday === -1 || plan.weekday === now.getDay()) &&
    now.toTimeString().slice(0, 5) === plan.time && plan.last !== now.toDateString()
}

export function createScheduler(db: VaultDatabase, engine: PatrolEngine) {
  db.db.exec(`CREATE TABLE IF NOT EXISTS patrol_schedule (
    project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, plan TEXT NOT NULL)`)
  const save = db.db.prepare('INSERT OR REPLACE INTO patrol_schedule VALUES (?, ?)')
  const list = db.db.prepare('SELECT plan FROM patrol_schedule')
  const plans = (): PatrolSchedule[] => (list.all() as {plan: string}[]).map(row => JSON.parse(row.plan))
  let stopped = false
  async function tick() {
    if (stopped) return
    const now = new Date()
    for (const plan of plans()) {
      if (!dueToday(plan, now)) continue
      const id = plan.options.projectId
      plan.last = now.toDateString()
      save.run(id, JSON.stringify(plan))
      try {
        await engine.startBatch(plan.options)
        plan.result = '已启动'
      } catch (e) {
        plan.result = e instanceof Error ? e.message : '启动失败'
      }
      if (stopped) return
      save.run(id, JSON.stringify(plan))
    }
  }
  const timer = setInterval(() => void tick().catch(console.error), 10000).unref()
  return {
    stop() { stopped = true; clearInterval(timer) },
    get: (id: string) => plans().find(p => p.options.projectId === id),
    set(id: string, plan: PatrolSchedule | null) {
      if (!plan) return db.db.prepare('DELETE FROM patrol_schedule WHERE project = ?').run(id)
      if (plan.options.projectId !== id || !/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time) ||
          !Number.isInteger(plan.weekday) || plan.weekday < -1 || plan.weekday > 6) throw Error('定时设置无效')
      save.run(id, JSON.stringify(plan))
    }
  }
}
