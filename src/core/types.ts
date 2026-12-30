export type FragmentOrigin = 'compost' | 'swarm' | 'scavenger' | 'user';
export interface CreativeFragment {
  id: string;
  content: string;
  score: number;
  origin: FragmentOrigin;
  tags: string[];
  domains: string[];
  source: string;
  createdAt: string;
  metadata: Record<string, unknown>;
}
export function seedToFragment(seed: { id: string; content: string; score: number; source: { fragments: string[]; collisionType: string; domains: string[] }; promotedAt: string; }): CreativeFragment {
  return {
    id: seed.id,
    content: seed.content,
    score: seed.score,
    origin: 'compost',
    tags: [seed.source.collisionType],
    domains: seed.source.domains,
    source: seed.source.fragments.join(', '),
    createdAt: seed.promotedAt,
    metadata: { collisionType: seed.source.collisionType, sourceFragments: seed.source.fragments, promotedAt: seed.promotedAt, },
  };
}
export function compostFragmentToFragment(fragment: { id: string; content: string; source: string; domain: string; tags: string[]; score?: number; metadata?: Record<string, unknown>; }): CreativeFragment {
  return {
    id: fragment.id,
    content: fragment.content,
    score: fragment.score ?? 0,
    origin: 'compost',
    tags: fragment.tags,
    domains: [fragment.domain],
    source: fragment.source,
    createdAt: new Date().toISOString(),
    metadata: fragment.metadata ?? {},
  };
}
export function minedFragmentToFragment(mined: { id: string; text: string; source: string; score: number; persona: string; round: number; tags: string[]; extractedAt: string; mode?: string; sessionPrompt?: string; }): CreativeFragment {
  return {
    id: mined.id,
    content: mined.text,
    score: mined.score,
    origin: 'swarm',
    tags: mined.tags,
    domains: [],
    source: mined.source,
    createdAt: mined.extractedAt,
    metadata: { persona: mined.persona, round: mined.round, mode: mined.mode ?? null, sessionPrompt: mined.sessionPrompt ?? null, },
  };
}
export function scavengerToFragment(extraction: { id: string; content: string; domain: string; score?: number; metadata?: Record<string, unknown>; tags?: string[]; source?: string; }): CreativeFragment {
  return {
    id: extraction.id,
    content: extraction.content,
    score: extraction.score ?? 0,
    origin: 'scavenger',
    tags: extraction.tags ?? [],
    domains: [extraction.domain],
    source: extraction.source ?? extraction.domain,
    createdAt: new Date().toISOString(),
    metadata: extraction.metadata ?? {},
  };
}
export function isFromOrigin(fragment: CreativeFragment, origin: FragmentOrigin): boolean { return fragment.origin === origin; }
export type { DomainType, BlendMode, Layer, LayerConfig, LayerMetadata, Composition, GlobalSettings, AudioSettings, CompositionMetadata, SinterProject, } from '../composition/types.js';
export { DEFAULT_LAYER_CONFIG, DEFAULT_GLOBAL_SETTINGS, createLayer, createLayerFromResponse, createComposition, exportProject, } from '../composition/types.js';
export type { Export, Import } from '../composition/adapters/index.js';
