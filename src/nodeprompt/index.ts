import { readFileSync } from 'node:fs';
import { createNodeData } from './types/index.js';
import type { EdgeData, NodeData } from './types/index.js';
import { synthesizePrompt as synthesize } from './synthesis/PromptSynthesizer.js';
export type { NodeType, AbstractionLevel, EpistemologicalFacet, RhetoricalFacet, Vec3, SphericalCoord, RadialCoord, FacetSet, NodeData, EdgeRelation, EdgeData, ExtractionConfig, } from './types/index.js';
export { NODE_COLORS, DEPTH_COLORS, EDGE_COLORS, createNodeData, computeBranchingFactor, allocateBudget, allocateLevelBudget, } from './types/index.js';
export { synthesizePrompt, renderTree, } from './synthesis/PromptSynthesizer.js';
export function enrichPromptFromGraphFile(prompt: string, graphPath: string): string {
  const graph = JSON.parse(readFileSync(graphPath, 'utf-8')) as { originalPrompt?: string; nodes?: Partial<NodeData>[]; edges?: Partial<EdgeData>[] };
  if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) throw new Error('Graph JSON must contain { nodes: [...], edges: [...] }');
  const nodes = graph.nodes.map((n) => {
    if (typeof n.id !== 'string' || typeof n.label !== 'string' || typeof n.type !== 'string') throw new Error('Every graph node needs string id, label and type');
    return createNodeData({ ...n, id: n.id, label: n.label, type: n.type });
  });
  const edges: EdgeData[] = graph.edges.map((e, i) => {
    if (typeof e.sourceId !== 'string' || typeof e.targetId !== 'string') throw new Error('Every graph edge needs string sourceId and targetId');
    return { id: `e${i}`, relation: 'cross-link', strength: 0.5, isUserCreated: true, isDeleted: false, isHierarchical: false, extractionPass: 0, ...e } as EdgeData;
  });
  return synthesize(prompt || graph.originalPrompt || '', nodes, edges);
}
