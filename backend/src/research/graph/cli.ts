import { existsSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { PostgresFinanceStore } from '../../finance/store.js'
import { HealthStore } from '../../health/store.js'
import { PlanningStore } from '../../planning/store.js'
import { SecretBox } from '../../planning/secrets.js'
import { readModuleContexts } from '../../trends/memory.js'
import { OllamaPlanner } from '../../trends/planner.js'
import { moduleSources } from '../connectors/modules.js'
import { KnowledgeStore } from '../knowledge/store.js'
import { profileScope } from '../schema.js'
import { GraphSync } from './sync.js'

if (existsSync('.env')) loadEnvFile('.env')
const { values } = parseArgs({ options: { profile: { type: 'string' } } })
const { profileId } = profileScope.parse({ profileId: values.profile })
const planningPath = process.env.PLANNING_DB_PATH || 'data/planning.sqlite'
const healthPath = process.env.HEALTH_DB_PATH || 'data/health.sqlite'
const trendsPath = process.env.TREND_MEMORY_PATH || 'data/trends.sqlite'
const planning = existsSync(planningPath) ? new PlanningStore(planningPath, SecretBox.ephemeral(), undefined, true) : undefined
const health = existsSync(healthPath) ? new HealthStore(healthPath, true) : undefined
const trends = existsSync(trendsPath) ? new DatabaseSync(trendsPath, { readOnly: true }) : undefined
const finance = process.env.DATABASE_URL ? new PostgresFinanceStore(process.env.DATABASE_URL) : undefined
const kb = new KnowledgeStore(process.env.RESEARCH_DB_PATH || 'data/research.sqlite')
try {
  const modules = moduleSources({ planning, finance, health, trends: trends && { moduleContexts: p => readModuleContexts(trends, p) } })
  const planner = process.env.TREND_LLM_MODEL ? new OllamaPlanner(process.env.TREND_LLM_MODEL, process.env.TREND_LLM_URL || 'http://127.0.0.1:11434') : undefined
  const sync = new GraphSync(kb.graph, modules, { now: () => new Date(), planner })
  console.log({ profileId, modules: modules.map(m => m.module), ...await sync.rebuild(profileId) })
} finally { kb.close(); planning?.close(); health?.close(); trends?.close(); await finance?.close() }

