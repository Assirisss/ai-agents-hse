import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { loadEnvFile } from 'node:process'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { DEMO_PROFILE, seedFinanceDemo } from '../finance/demo.js'
import { PaymentService } from '../finance/payments.js'
import { FinanceService } from '../finance/service.js'
import { MemoryFinanceStore, PostgresFinanceStore } from '../finance/store.js'
import { HealthService } from '../health/service.js'
import { HealthStore } from '../health/store.js'
import { SecretBox } from '../planning/secrets.js'
import { PlanningService } from '../planning/service.js'
import { PlanningStore } from '../planning/store.js'
import { addDays, localDate } from '../planning/time.js'
import { KnowledgeStore } from '../research/knowledge/store.js'
import { ResearchService } from '../research/service.js'
import { WardrobeStore } from '../wardrobe/store.js'
import { prepareWardrobe, seedHealth, seedPlanning, seedResearch, seedWardrobe, timeZone } from './fixtures.js'
import { financeEmpty, inspectDemo, profile, type DemoDatabases } from './guard.js'

function databasePaths(env: NodeJS.ProcessEnv): DemoDatabases {
  const paths = {
    planning: env.PLANNING_DB_PATH || 'data/planning.sqlite', health: env.HEALTH_DB_PATH || 'data/health.sqlite',
    research: env.RESEARCH_DB_PATH || 'data/research.sqlite', wardrobe: env.WARDROBE_DB_PATH || 'data/wardrobe.sqlite',
    trends: env.TREND_MEMORY_PATH || 'data/trends.sqlite', orchestrator: env.ORCHESTRATOR_DB_PATH || 'data/orchestrator.sqlite',
  }
  if (Object.values(paths).includes(':memory:')) throw new Error('Для демостенда нужны постоянные базы на отдельных томах.')
  return paths
}

type Manifest = { version: 1; dates: string[]; hashes: Record<string, string> }

/** This command adds a single fixture set and never resets a populated default profile. */
export async function seedDefenseDemo(env: NodeJS.ProcessEnv = process.env, now = new Date()) {
  if (!env.DATABASE_URL?.trim()) throw new Error('Для демостенда укажите DATABASE_URL.')
  const paths = databasePaths(env)
  const marker = resolve(paths.orchestrator + '.defense-seed.json')
  const url = new URL(env.PLANNING_PUBLIC_URL || 'http://localhost:5173')
  url.searchParams.set('section', 'assistant')
  url.searchParams.delete('financeProfile')
  const finance = new PostgresFinanceStore(env.DATABASE_URL)
  try {
    await finance.migrate()
    const lock = await finance.pool.connect()
    try {
      const acquired = await lock.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(72619823) AS ok')
      if (!acquired.rows[0].ok) throw new Error('Демостенд уже заполняется.')
      const current = await inspectDemo(paths, finance)
      if (existsSync(marker)) {
        const manifest = JSON.parse(await readFile(marker, 'utf8')) as Manifest
        if (manifest.version !== 1 || !isDeepStrictEqual(manifest.hashes, current.hashes)) {
          throw new Error('Данные default изменились после заполнения. Сценарий не перезаписывает данные.')
        }
        return { status: 'already-seeded', profileId: profile, dates: manifest.dates, url: url.href }
      }
      if (current.occupied.length) throw new Error('В профиле default уже есть данные: ' + current.occupied.join(', ') + '. Для заполнения нужен отдельный чистый стенд.')

      const date = localDate(now, timeZone)
      const dates = [date, addDays(date, 1), addDays(date, 2)]
      const preparedWardrobe = await prepareWardrobe(now)
      const stagedFinance = new MemoryFinanceStore()
      await seedFinanceDemo(stagedFinance, undefined, now)
      const sampleLedger = new FinanceService(stagedFinance, undefined, undefined, { now: () => now })
      const travel = await sampleLedger.createDraft(DEMO_PROFILE, { kind: 'expense', amount: 42_500, date, accountId: 'cash', categoryId: 'transport', description: 'Поездка на репетицию «Маяка» (демо)' })
      await sampleLedger.confirmDraft(DEMO_PROFILE, travel.id, travel.revision ?? 0)
      const financeFixture = await stagedFinance.read(DEMO_PROFILE)
      await finance.transact(profile, current => {
        if (!financeEmpty(current)) throw new Error('В профиле default уже есть финансовые данные.')
        Object.assign(current, financeFixture)
      })

      const planning = new PlanningService(new PlanningStore(paths.planning, SecretBox.ephemeral(), () => now), undefined, { clock: () => now })
      try {
        seedPlanning(planning, dates)
        await new PaymentService(finance, new FinanceService(finance), planning, { now: () => now }).sync(profile)
        if ((await finance.readPayments(profile)).some(payment => payment.syncStatus !== 'synced')) throw new Error('Демо-платежи не синхронизировались с календарём.')
      } finally { planning.close() }

      const health = new HealthService(new HealthStore(paths.health))
      try { await seedHealth(health, date) } finally { health.close() }
      const wardrobe = new WardrobeStore(paths.wardrobe, () => now)
      try { seedWardrobe(wardrobe, preparedWardrobe, dates, now) } finally { wardrobe.close() }
      const research = new ResearchService(new KnowledgeStore(paths.research), {
        external: [], graphExtract: false, graphSummarize: false, now: () => now,
      })
      let report: Awaited<ReturnType<typeof seedResearch>>
      try { report = await seedResearch(research) } finally { research.close() }

      const { hashes } = await inspectDemo(paths, finance)
      const manifest: Manifest = { version: 1, dates, hashes }
      await mkdir(dirname(marker), { recursive: true, mode: 0o700 })
      await writeFile(marker + '.tmp', JSON.stringify(manifest) + '\n', { mode: 0o600 })
      await rename(marker + '.tmp', marker)
      return { status: 'seeded', profileId: profile, dates, financialOperations: financeFixture.operations.length, garments: preparedWardrobe.length, research: report, url: url.href }
    } finally { lock.release(true) }
  } finally { await finance.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== '--seed-default') throw new Error('Запустите с --seed-default только на выделенном чистом демостенде.')
    if (existsSync('.env')) loadEnvFile('.env')
    console.log(JSON.stringify(await seedDefenseDemo()))
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Не удалось заполнить демостенд.')
    process.exitCode = 1
  }
}
