/**
 * JSON Schema Validation for Deserialization Security (CWE-502)
 * 
 * This module provides Zod schemas for validating JSON data during deserialization,
 * preventing prototype pollution and ensuring type safety.
 */
import { z } from 'zod';
import type { CreativeLabelAdmission } from '../learning/CreativeLabelAdmission.js';
import { Logger } from '../utils/Logger.js';
const FragmentMetadataSchema = z.object({
  fileType: z.string(),
  timestamp: z.string(),
  hash: z.string(),
  size: z.number(),
  extractedAt: z.string(),
  dimensions: z.object({ width: z.number(), height: z.number() }).optional(),
  format: z.string().optional(),
  sampleRate: z.number().optional(),
  duration: z.number().optional(),
  channels: z.number().optional(),
  bpm: z.number().optional(),
  musicalKey: z.string().optional(),
  gps: z.object({ lat: z.number(), lon: z.number() }).optional(),
  aspectRatio: z.string().optional(),
  exposure: z.number().optional(),
  iso: z.number().optional(),
  vertexCount: z.number().optional(),
  loc: z.number().optional(),
  language: z.string().optional(),
});
const CompostProvenanceSchema = z.object({
  ancestorDigests: z.array(z.string().regex(/^[a-f0-9]{64}$/)),
  taint: z.enum(['accepted', 'unknown', 'rejected', 'failed']),
  qualityAuthority: z.literal(false),
});
const CompostFragmentSchema = z.object({
  id: z.string(),
  source: z.string(),
  domain: z.string(),
  layer: z.enum(['semantic', 'structured', 'raw']),
  content: z.string(),
  metadata: FragmentMetadataSchema,
  tags: z.array(z.string()),
  score: z.number().optional(),
  provenance: CompostProvenanceSchema.optional(),
});
const SeedSourceSchema = z.object({ fragments: z.array(z.string()), collisionType: z.string(), domains: z.array(z.string()), });
export const SeedSchema = z.object({
  id: z.string(),
  content: z.string(),
  score: z.number(),
  source: SeedSourceSchema,
  promotedAt: z.string(),
  usedBy: z.array(z.string()),
  useCount: z.number(),
  lastUsedAt: z.string().optional(),
  reuse: z.object({ retrieved: z.number(), injected: z.number(), helpful: z.number(), harmful: z.number(), attributions: z.array(z.string()), }).optional(),
  provenance: CompostProvenanceSchema.optional(),
  embedding: z.array(z.number()).optional(),
  embeddingModel: z.string().optional(),
  embeddedAt: z.string().optional(),
  lir: z.any().optional(), // LIRToken is complex, use loose validation
});
export const SoupStateSchema = z.object({
  population: z.array(CompostFragmentSchema).default([]),
  generation: z.number().default(0),
  bestSeed: CompostFragmentSchema.nullable().default(null),
  totalSeedsPromoted: z.number().default(0),
  domainHeatmap: z.record(z.string(), z.number()).default({}),
  lastCycleAt: z.string().default(''),
});
const ArchiveEntrySchema = z.object({
  id: z.string(),
  domain: z.string(),
  prompt: z.string(),
  output: z.string(),
  qualityScore: z.number(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.string(),
  usedCount: z.number().optional(),
  userRating: z.number().optional(),
  confidence: z.number().optional(),
  failureClass: z.string().optional(),
  creativeLabel: z.custom<CreativeLabelAdmission>(value => typeof value === 'object' && value !== null && !Array.isArray(value),).optional(),
});
export const ArchiveDataSchema = z.object({ archives: z.record(z.string(), z.array(ArchiveEntrySchema)), lastUpdated: z.string(), });
export const PersistedLoopStateSchema = z.object({ bestFitness: z.number(), iterationsSinceLastImprovement: z.number(), budgetUsed: z.number(), totalIterations: z.number(), savedAt: z.string(), });
export function safeJsonParse<T>(
  json: string, schema: z.ZodSchema<T>, context?: string
): T | null {
  try {
    const parsed = JSON.parse(json);
    return schema.parse(parsed);
  } catch (err) {
    const contextMsg = context ? ` in ${context}` : '';
    if (err instanceof z.ZodError) {
      Logger.error('Security', `Schema validation failed${contextMsg}:`, err.issues);
    } else {
      Logger.error('Security', `Invalid JSON${contextMsg}:`, err);
    }
    return null;
  }
}
export function safeJsonParseWithDefault<T>(
  json: string, schema: z.ZodSchema<T>, defaultValue: T, context?: string
): T {
  const result = safeJsonParse(json, schema, context);
  return result ?? defaultValue;
}
