import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { FinanceSnapshot } from '../../../shared/finance.js'
import { emptyFinance, tables, type PostgresFinanceStore } from '../finance/store.js'
import { HealthStore } from '../health/store.js'

export const profile = 'default'
export type DemoDatabases = Record<'planning' | 'health' | 'wardrobe' | 'research' | 'trends' | 'orchestrator', string>

const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"'
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function starterExercises() {
  const store = new HealthStore()
  try { return new Map(store.state(profile).exercises.map(exercise => [exercise.id, exercise])) }
  finally { store.close() }
}

function inspectSqlite(kind: keyof DemoDatabases, path: string) {
  const hash = createHash('sha256')
  if (!existsSync(path)) return { empty: true, hash: hash.digest('hex') }
  const db = new DatabaseSync(path, { readOnly: true })
  const starter = kind === 'health' ? starterExercises() : undefined
  let empty = true
  let hasHealthProfile = false, exercises = 0
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN')
    const tables = db.prepare("SELECT name FROM pragma_table_list WHERE schema='main' AND type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name").all()
    for (const { name } of tables) {
      const table = String(name)
      const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => String(row.name))
      const owner = columns.find(column => ['profile', 'profile_id', 'profileId'].includes(column)) ?? (table === 'profiles' ? 'id' : undefined)
      const global = kind === 'wardrobe' || kind === 'planning' && table === 'app_secrets'
      if (!owner && !global) continue
      // Financial conversation IDs in the orchestrator may be keyed by [profile, conversationId].
      const key = kind === 'orchestrator' && table === 'conversations'
        ? "CASE WHEN json_valid(profile) THEN json_extract(profile,'$[0]') ELSE profile END"
        : owner && quote(owner)
      const rows = db.prepare(`SELECT * FROM ${quote(table)}${global ? '' : ` WHERE ${key}=?`}`).iterate(...(global ? [] : [profile]))
      const rowHashes: string[] = []
      for (const row of rows) {
        if (!healthDefault(table, row, starter)) empty = false
        if (starter && table === 'profiles') hasHealthProfile = true
        if (starter && table === 'records' && row.kind === 'exercises') exercises++
        rowHashes.push(digest(Object.values(row).map(value => value instanceof Uint8Array ? Buffer.from(value).toString('base64') : value)))
      }
      if (rowHashes.length) hash.update(JSON.stringify([table, rowHashes.sort()]))
    }
    return { empty: empty && (!hasHealthProfile || exercises === starter?.size), hash: hash.digest('hex') }
  } finally { db.close() }
}

function healthDefault(table: string, row: Record<string, SQLOutputValue>, starter?: ReturnType<typeof starterExercises>) {
  if (!starter) return false
  if (table === 'profiles') return row.settings === null
  return table === 'records' && row.kind === 'exercises' && isDeepStrictEqual(JSON.parse(String(row.value)), starter.get(String(row.id)))
}

export function financeEmpty(snapshot: FinanceSnapshot) {
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)
  const baseline = emptyFinance()
  return isDeepStrictEqual({ ...snapshot, categories: snapshot.categories.toSorted(byId) }, { ...baseline, categories: baseline.categories.toSorted(byId) })
}

export async function inspectDemo(paths: DemoDatabases, finance: PostgresFinanceStore) {
  const sqlite = Object.entries(paths).map(([kind, path]) => [kind, inspectSqlite(kind as keyof DemoDatabases, path)] as const)
  const modules = [...sqlite, ['finance', await inspectFinance(finance)] as const]
  return {
    occupied: modules.filter(([, state]) => !state.empty).map(([kind]) => kind),
    hashes: Object.fromEntries(modules.map(([kind, state]) => [kind, state.hash])),
  }
}

async function inspectFinance(finance: PostgresFinanceStore) {
  const client = await finance.pool.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const meta = (await client.query<{ value: Record<string, unknown> }>('SELECT value FROM finance_profiles WHERE id=$1', [profile])).rows[0]?.value
    const snapshot = emptyFinance()
    if (meta) for (const [field, table] of Object.entries(tables)) {
      const { rows } = await client.query<{ value: unknown }>(`SELECT value FROM ${table} WHERE profile_id=$1 ORDER BY id`, [profile])
      Object.assign(snapshot, { [field]: rows.map(row => row.value) })
    }
    const links = (await client.query('SELECT * FROM finance_telegram_links WHERE profile_id=$1', [profile])).rows
    const codes = (await client.query('SELECT * FROM finance_link_codes WHERE profile_id=$1', [profile])).rows
    const defaultMeta = Object.entries(meta ?? {}).every(([key, value]) => ['telegramPendingDraftId', 'telegramConversationId'].includes(key) && value === null)
    return { empty: defaultMeta && !links.length && !codes.length && financeEmpty(snapshot), hash: digest([snapshot, meta, links, codes]) }
  } finally { await client.query('ROLLBACK').finally(() => client.release()) }
}
