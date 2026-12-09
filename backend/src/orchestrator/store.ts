import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { OrchestratorSettings } from '../../../shared/orchestrator.js'
import { domains, settingsSchema } from './schema.js'

export type DeliveryKey = { profile: string; chat: string; date: string; kind: 'morning' }
export class OrchestratorStore {
  private readonly db: DatabaseSync
  constructor(path = process.env.ORCHESTRATOR_DB_PATH || 'data/orchestrator.sqlite') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    if (path !== ':memory:') chmodSync(path, 0o600)
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;
      CREATE TABLE IF NOT EXISTS settings(profile TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS conversations(profile TEXT PRIMARY KEY, id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS insight_feedback(profile TEXT, id TEXT, fingerprint TEXT,
        dismissed INTEGER NOT NULL, snoozedUntil INTEGER, PRIMARY KEY(profile,id,fingerprint));
      CREATE TABLE IF NOT EXISTS deliveries(profile TEXT, chat TEXT, date TEXT, kind TEXT,
        status TEXT NOT NULL CHECK(status IN ('sending','sent','failed','uncertain')),
        attempts INTEGER NOT NULL, updatedAt INTEGER NOT NULL, PRIMARY KEY(profile,chat,date,kind));`)
  }
  close() { this.db.close() }
  settings(profile: string): OrchestratorSettings {
    const row = this.db.prepare('SELECT value FROM settings WHERE profile=?').get(profile)
    return row ? settingsSchema.parse(JSON.parse(String(row.value))) : {
      domains: [...domains], telegramMorning: false, telegramDomains: ['planning', 'wardrobe', 'research'], morningTime: '08:00',
    }
  }
  saveSettings(profile: string, raw: OrchestratorSettings) {
    const value = settingsSchema.parse(raw)
    this.db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(profile) DO UPDATE SET value=excluded.value').run(profile, JSON.stringify(value))
    return value
  }
  morningProfiles() {
    return this.db.prepare("SELECT profile FROM settings WHERE json_extract(value,'$.telegramMorning')=1").all().map(row => String(row.profile))
  }
  // Reserve the identity before touching Postgres, so concurrent requests and crash recovery reuse it.
  conversationId(profile: string, replace?: string, conversation?: string) {
    if (conversation) profile = JSON.stringify([profile, conversation])
    if (replace) this.db.prepare('UPDATE conversations SET id=? WHERE profile=? AND id=?').run(randomUUID(), profile, replace)
    this.db.prepare('INSERT OR IGNORE INTO conversations VALUES (?,?)').run(profile, randomUUID())
    return String(this.db.prepare('SELECT id FROM conversations WHERE profile=?').get(profile)!.id)
  }
  saveFeedback(profile: string, id: string, fingerprint: string, snoozedUntil: number | null) {
    this.db.prepare('INSERT OR REPLACE INTO insight_feedback VALUES(?,?,?,?,?)')
      .run(profile, id, fingerprint, Number(snoozedUntil === null), snoozedUntil)
  }
  feedback(profile: string, id: string, fingerprint: string, now: number) {
    return this.db.prepare('SELECT dismissed,snoozedUntil FROM insight_feedback WHERE profile=? AND id=? AND fingerprint=? AND (dismissed=1 OR snoozedUntil>?)')
      .get(profile, id, fingerprint, now)
  }
  expireClaims(now: number) {
    this.db.prepare("UPDATE deliveries SET status='uncertain', updatedAt=? WHERE status='sending' AND updatedAt < ?").run(now, now - 120_000)
  }
  claim(key: DeliveryKey, now: number) {
    return Boolean(this.db.prepare(`INSERT INTO deliveries VALUES(?,?,?,?,'sending',1,?)
      ON CONFLICT(profile,chat,date,kind) DO UPDATE SET status='sending',attempts=attempts+1,updatedAt=excluded.updatedAt
      WHERE deliveries.status='failed' AND attempts<3 AND deliveries.updatedAt <= excluded.updatedAt-60000`)
      .run(key.profile, key.chat, key.date, key.kind, now).changes)
  }
  finish(key: DeliveryKey, status: 'sent' | 'failed' | 'uncertain', now: number) {
    this.db.prepare("UPDATE deliveries SET status=?,updatedAt=? WHERE profile=? AND chat=? AND date=? AND kind=? AND status='sending'")
      .run(status, now, key.profile, key.chat, key.date, key.kind)
  }
}
