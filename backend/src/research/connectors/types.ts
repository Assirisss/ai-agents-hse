import type { ResearchSource, SourceSelection } from '../../../../shared/research.js'
import type { Module, ModuleQuery } from './modules.js'
import type { SearchObserver, SearchOptions } from '../../trends/web.js'
import type { Request } from '../schema.js'

export interface SourceHit extends ResearchSource {
  text?: string
  readable?: boolean
}
export type SourceDocument = SourceHit & { text: string }
export type SearchScope = Pick<Request, 'profileId' | 'domain' | 'depth'> & SearchObserver & { graphMode?: 'local' | 'global'; aggregate?: ModuleQuery; recentWindow?: SearchOptions }
export interface SourceConnector {
  kind: SourceSelection | 'wikipedia'
  module?: Module
  available(): boolean
  search(query: string, opts: SearchScope, signal: AbortSignal): Promise<SourceHit[]>
  read?(hit: SourceHit, signal: AbortSignal, profileId?: string): Promise<SourceDocument>
}
