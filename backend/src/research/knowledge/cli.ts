import { existsSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import { delimiter } from 'node:path'
import { parseArgs } from 'node:util'
import { profileScope, domainSchema } from '../schema.js'
import { indexFiles } from './files.js'
import { configuredEmbedder } from './embed.js'
import { KnowledgeStore } from './store.js'

if (existsSync('.env')) loadEnvFile('.env')
const { values, positionals } = parseArgs({ allowPositionals: true, options: { profile: { type: 'string' }, domain: { type: 'string', default: 'all' } } })
const store = new KnowledgeStore(process.env.RESEARCH_DB_PATH || 'data/research.sqlite', configuredEmbedder())
try {
  const results = await indexFiles(store, (process.env.RESEARCH_DOC_ROOTS || '').split(delimiter).filter(Boolean), positionals,
    profileScope.parse({ profileId: values.profile }).profileId, domainSchema.parse(values.domain))
  console.log({ files: results.length, duplicates: results.filter(x => x.deduplicated).length, retrieval: store.capabilities() })
} finally { store.close() }
