import { randomUUID } from 'node:crypto'
import type { VaultDatabase } from '../db/database'
import type { PatrolEngine } from './patrol-engine'
import type { PatrolSchedule } from '../../shared-types'

const MINUTE = 60_000
const DAY = 1440 * MINUTE
const CATCH_UP = 120 * MINUTE
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const formatters = new Map<string, Intl.DateTimeFormat>()

// A UTC-encoded wall clock lets us do calendar arithmetic independently of
// the computer's current time zone, including after a flight or a DST change.
function wallClock(utc: number, timeZone: string) {
  if (!formatters.has(timeZone)) {
    formatters.set(
      timeZone,
      new Intl.DateTimeFormat('en-GB', {
        timeZone,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        hourCycle: 'h23'
      })
    )
  }
  const fields = Object.fromEntries(
    formatters
      .get(timeZone)!
      .formatToParts(utc)
      .map((p) => [p.type, Number(p.value)])
  )
  return Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute)
}

function fromWallClock(wall: number, timeZone: string) {
  // Prefer the earlier occurrence of a repeated hour. For a spring-forward gap
  // move forward by the gap instead of silently dropping the day's run.
  const before = wall - DAY
  const guess = wall - (wallClock(before, timeZone) - before)
  const correction = wall - wallClock(guess, timeZone)
  const corrected = guess + correction
  return correction && wallClock(corrected, timeZone) === wall ? corrected : guess
}

function dayName(wall: number) {
  const date = new Date(wall)
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()).toDateString()
}

export function dueToday(plan: PatrolSchedule, now: Date) {
  const wall = wallClock(now.getTime(), plan.timeZone || localZone())
  return (
    (plan.weekday === -1 || plan.weekday === new Date(wall).getUTCDay()) &&
    new Date(wall).toISOString().slice(11, 16) === plan.time &&
    plan.last !== dayName(wall)
  )
}

interface Occurrence {
  plan_id: string
  project: string
  due_at: string
  batch_id: string | null
  status: 'queued' | 'confirm' | 'error' | 'started' | 'cancelled'
  message: string
}

export function createScheduler(db: VaultDatabase, engine: PatrolEngine) {
  const sql = db.db
  sql.exec(`CREATE TABLE IF NOT EXISTS patrol_schedule (
    project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, plan TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS schedule_occurrences (
      plan_id TEXT NOT NULL,
      due_at TEXT NOT NULL,
      project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      batch_id TEXT REFERENCES batches(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      message TEXT NOT NULL,
      PRIMARY KEY(plan_id,due_at));
    CREATE INDEX IF NOT EXISTS schedule_queue ON schedule_occurrences(status,due_at);`)
  const save = sql.prepare('INSERT OR REPLACE INTO patrol_schedule VALUES (?, ?)')
  const list = sql.prepare('SELECT plan FROM patrol_schedule ORDER BY rowid')
  const plans = (): PatrolSchedule[] => (list.all() as { plan: string }[]).map((row) => JSON.parse(row.plan))
  const savePlan = (plan: PatrolSchedule) => save.run(plan.options.projectId, JSON.stringify(plan))
  const waiting = sql.prepare(`SELECT * FROM schedule_occurrences
    WHERE plan_id=? AND status IN ('queued','confirm','error') ORDER BY due_at`)
  const next = sql.prepare(
    `SELECT * FROM schedule_occurrences WHERE status='queued' ORDER BY due_at,rowid LIMIT 1`
  )
  const setState = sql.prepare(
    'UPDATE schedule_occurrences SET status=?,message=?,batch_id=? WHERE plan_id=? AND due_at=?'
  )
  let stopped = false

  // Legacy plans used the device zone and a local toDateString() marker.
  for (const plan of plans()) {
    const unbound = plan.options.autoAnalyze && !plan.options.analysisTarget
    if (plan.id && plan.timeZone && plan.createdAt && !unbound) continue
    if (unbound) {
      plan.options.autoAnalyze = false
      plan.result = '旧计划未确认模型接收方，已改用本地规则'
    }
    plan.id ||= randomUUID()
    plan.timeZone ||= localZone()
    const midnight = Math.floor(wallClock(Date.now(), plan.timeZone) / DAY) * DAY
    plan.createdAt ||= new Date(
      Math.min(fromWallClock(midnight, plan.timeZone), Date.now() - CATCH_UP)
    ).toISOString()
    savePlan(plan)
  }

  function enqueue(plan: PatrolSchedule, dueAt: string, batchId: string | null = null) {
    try {
      const id = batchId || engine.prepareBatch(plan.options)
      setState.run('queued', '等待执行', id, plan.id, dueAt)
      plan.result = '已排队'
    } catch (error) {
      // A changed fixed sample or an expired login needs user intervention.
      plan.result = error instanceof Error ? error.message : '无法准备巡检'
      setState.run('error', plan.result, batchId, plan.id, dueAt)
    }
  }

  const collect = sql.transaction((plan: PatrolSchedule, now: number) => {
    const zone = plan.timeZone!
    const start = plan.checkedThrough ? Date.parse(plan.checkedThrough) + MINUTE : Date.parse(plan.createdAt!)
    if (start > now) return
    const [hour, minute] = plan.time.split(':').map(Number)
    const first = Math.floor(wallClock(start, zone) / DAY) * DAY
    const end = wallClock(now, zone)
    for (let day = first; day <= end; day += DAY) {
      if (plan.weekday !== -1 && plan.weekday !== new Date(day).getUTCDay()) continue
      const due = fromWallClock(day + (hour * 60 + minute) * MINUTE, zone)
      if (due < start || due > now || plan.last === dayName(day)) continue
      const dueAt = new Date(due).toISOString()
      const added = sql
        .prepare(
          `INSERT OR IGNORE INTO schedule_occurrences
        (plan_id,due_at,project,status,message) VALUES (?,?,?,'confirm','错过超过两小时，等待确认')`
        )
        .run(plan.id, dueAt, plan.options.projectId)
      if (added.changes) {
        if (now - due <= CATCH_UP) enqueue(plan, dueAt)
        else plan.result = '已超过补跑窗口，等待确认'
      }
      plan.checkedThrough = dueAt
      plan.last = dayName(day)
      savePlan(plan)
    }
  })

  function tick() {
    if (stopped || !sql.open) return
    const now = Date.now()
    for (const plan of plans()) collect(plan, now)
    if (engine.busy) return
    const row = next.get() as Occurrence | undefined
    if (!row) return
    const plan = plans().find((p) => p.id === row.plan_id)
    if (!plan || !row.batch_id) return
    const batch = sql.prepare('SELECT status FROM batches WHERE id=?').get(row.batch_id) as { status: string }
    try {
      // If interrupted after the engine claimed the batch, never launch it twice.
      if (batch.status === 'queued') engine.runPrepared(row.batch_id)
      plan.result = '已启动'
      setState.run('started', plan.result, row.batch_id, row.plan_id, row.due_at)
    } catch (error) {
      plan.result = error instanceof Error ? error.message : '无法启动巡检'
      setState.run('error', plan.result, row.batch_id, row.plan_id, row.due_at)
    }
    savePlan(plan)
  }
  function cancel(row: Occurrence) {
    if (row.batch_id) {
      sql
        .prepare("UPDATE batches SET status='aborted',finished_at=? WHERE id=? AND status='queued'")
        .run(new Date().toISOString(), row.batch_id)
    }
    setState.run('cancelled', '已取消', row.batch_id, row.plan_id, row.due_at)
  }
  function wake() {
    try {
      tick()
    } catch (error) {
      console.error('定时巡检检查失败', error)
    }
  }
  const timer = setInterval(wake, 10000).unref()
  queueMicrotask(wake)
  return {
    tick,
    wake,
    stop() {
      stopped = true
      clearInterval(timer)
    },
    clearHistory: sql.transaction((id: string) => {
      const plan = plans().find((p) => p.options.projectId === id)
      if (plan) {
        // Forget pending confirmations as well as queued batches. A wake event
        // must not recreate the plan instances the operator just cleared.
        sql.prepare('DELETE FROM schedule_occurrences WHERE project=?').run(id)
        plan.checkedThrough = new Date(Math.floor(Date.now() / MINUTE) * MINUTE).toISOString()
        delete plan.result
        delete plan.last
        savePlan(plan)
      }
      return engine.clearHistory(id)
    }),
    get(id: string): PatrolSchedule | undefined {
      const plan = plans().find((p) => p.options.projectId === id)
      if (!plan) return
      plan.waiting = waiting.all(plan.id).map((item) => {
        const row = item as Occurrence
        return { dueAt: row.due_at, status: row.status as 'queued' | 'confirm' | 'error', message: row.message }
      })
      return plan
    },
    resolve(id: string, dueAt: string, run: boolean) {
      sql.transaction(() => {
        const plan = plans().find((p) => p.options.projectId === id)
        const row = plan && (waiting.all(plan.id) as Occurrence[]).find((o) => o.due_at === dueAt)
        if (!row || !plan) throw Error('定时任务状态已改变，请刷新后重试')
        if (run) enqueue(plan, dueAt, row.batch_id)
        else {
          cancel(row)
          plan.result = '已取消本次执行'
        }
        savePlan(plan)
      })()
      tick()
    },
    set: sql.transaction((id: string, plan: PatrolSchedule | null) => {
      const previous = plans().find((p) => p.options.projectId === id)
      if (previous) for (const row of waiting.all(previous.id) as Occurrence[]) cancel(row)
      if (!plan) {
        sql.prepare('DELETE FROM patrol_schedule WHERE project = ?').run(id)
        return
      }
      if (
        plan.options.projectId !== id ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time) ||
        !Number.isInteger(plan.weekday) ||
        plan.weekday < -1 ||
        plan.weekday > 6
      )
        throw Error('定时设置无效')
      const timeZone = plan.timeZone || localZone()
      if (plan.options.autoAnalyze && !plan.options.analysisTarget) throw Error('请先确认自动判读的模型接收方')
      wallClock(Date.now(), timeZone) // reject invalid time zones before saving
      savePlan({
        id: randomUUID(),
        timeZone,
        createdAt: new Date(Math.floor(Date.now() / MINUTE) * MINUTE).toISOString(),
        options: plan.options,
        time: plan.time,
        weekday: plan.weekday
      })
    })
  }
}
