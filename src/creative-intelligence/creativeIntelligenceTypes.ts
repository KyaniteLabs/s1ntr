export const CREATIVE_PRINCIPLE_MANIFEST_SCHEMA = 'sinter.creative-principle-manifest' as const;
export const CREATIVE_PRINCIPLE_CONTRACT_SCHEMA = 'sinter.creative-principle-contract' as const;
export const CREATIVE_THESIS_SCHEMA = 'sinter.creative-thesis' as const;
export const CREATIVE_PRINCIPLE_MANIFEST_VERSION = 1 as const;
export const CREATIVE_PRINCIPLE_CONTRACT_VERSION = 1 as const;
export const CREATIVE_THESIS_VERSION = 1 as const;
export const COLOR_COMPOSITION_MANIFEST_SCHEMA = 'sinter.color-composition-manifest' as const;
export const COLOR_COMPOSITION_MANIFEST_VERSION = 1 as const;
export const MUSIC_SOUND_MANIFEST_SCHEMA = 'sinter.music-sound-manifest' as const;
export const MUSIC_SOUND_MANIFEST_VERSION = 1 as const;
export const INTERACTION_A11Y_MANIFEST_SCHEMA = 'sinter.interaction-a11y-manifest' as const;
export const INTERACTION_A11Y_MANIFEST_VERSION = 1 as const;
export const INTERACTION_A11Y_BOUNDED_REVISION_MAX = 1 as const;
export type ColorCompositionRowType = 'color' | 'composition';
export type ColorCompositionDisposition = 'supported' | 'unsupported';
export type MusicSoundRowDomain = 'p5' | 'three' | 'strudel' | 'tone';
export type MusicSoundDisposition = 'supported' | 'unsupported';
export interface MusicSoundSourceRow {
  readonly source: typeof MUSIC_SOUND_MANIFEST_SCHEMA;
  readonly sourceVersion: typeof MUSIC_SOUND_MANIFEST_VERSION;
  readonly domain: MusicSoundRowDomain;
  readonly name: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly sourceDigest: string;
}
export interface MusicSoundDispositionEntry {
  readonly row: MusicSoundSourceRow;
  readonly contractId: string | null;
  readonly contractDigest: string;
  readonly sourceDigest: string;
  readonly disposition: MusicSoundDisposition;
  readonly runtimePath: string | null;
  readonly scenarioIds: readonly string[];
  readonly reason?: string;
}
export interface ColorCompositionSourceRow {
  readonly source: typeof COLOR_COMPOSITION_MANIFEST_SCHEMA;
  readonly sourceVersion: typeof COLOR_COMPOSITION_MANIFEST_VERSION;
  readonly rowType: ColorCompositionRowType;
  readonly name: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly sourceDigest: string;
}
export interface ColorCompositionDispositionEntry {
  readonly row: ColorCompositionSourceRow;
  readonly principleId: string | null;
  readonly contractDigest: string;
  readonly sourceDigest: string;
  readonly disposition: ColorCompositionDisposition;
  readonly reason?: string;
}
export type InteractionA11yRowType = 'interaction' | 'accessibility';
export type InteractionA11yDisposition = 'supported' | 'historical' | 'unsupported';
export interface InteractionA11ySourceRow {
  readonly source: typeof INTERACTION_A11Y_MANIFEST_SCHEMA;
  readonly sourceVersion: typeof INTERACTION_A11Y_MANIFEST_VERSION;
  readonly rowType: InteractionA11yRowType;
  readonly name: string;
  readonly description: string;
  readonly keywords: readonly string[];
  readonly sourceDigest: string;
}
export interface InteractionA11yDispositionEntry {
  readonly row: InteractionA11ySourceRow;
  readonly principleId: string | null;
  readonly contractDigest: string;
  readonly sourceDigest: string;
  readonly disposition: InteractionA11yDisposition;
  readonly reason?: string;
}
export type CreativePrincipleStatus = 'hard' | 'soft';
export type CreativeThesisDisposition = 'supported' | 'unsupported';
export type ThesisPrincipleDisposition = 'selected' | 'relevant' | 'unsupported';
export interface CreativePrincipleContract {
  readonly schema: typeof CREATIVE_PRINCIPLE_CONTRACT_SCHEMA;
  readonly schemaVersion: typeof CREATIVE_PRINCIPLE_CONTRACT_VERSION;
  readonly identity: { readonly id: string; readonly name: string; readonly aliases: readonly string[] };
  readonly domain: { readonly domain: string; readonly category: string };
  readonly theory: { readonly claim: string; readonly mechanism: string };
  readonly controllableVariables: readonly { readonly id: string; readonly label: string; readonly description: string }[];
  readonly positiveApplicability: readonly string[];
  readonly negativeApplicability: readonly string[];
  readonly prerequisites: readonly string[];
  readonly compatiblePrinciples: readonly string[];
  readonly conflictingPrinciples: readonly string[];
  readonly status: CreativePrincipleStatus;
  readonly domainAdapters: Readonly<Record<string, { readonly translation: string; readonly controls: readonly string[] }>>;
  readonly observablePerceptualEvidence: readonly { readonly id: string; readonly signal: string; readonly description: string }[];
  readonly revisionOperators: readonly { readonly id: string; readonly label: string; readonly operation: string }[];
  readonly intentionalViolationRules: readonly { readonly rule: string; readonly evidence: string }[];
  readonly provenance: { readonly sources: readonly { readonly id: string; readonly title: string; readonly locator: string }[]; readonly curator: string };
  readonly confidence: { readonly score: number; readonly rationale: string };
  readonly supersession: { readonly state: 'active' | 'superseded'; readonly supersedes?: string; readonly supersededBy?: string };
}
export interface CreativePrincipleManifest {
  readonly schema: typeof CREATIVE_PRINCIPLE_MANIFEST_SCHEMA;
  readonly schemaVersion: typeof CREATIVE_PRINCIPLE_MANIFEST_VERSION;
  readonly contracts: Readonly<Record<string, CreativePrincipleContract>>;
}
export interface CreativeThesisCitation { readonly principleId: string; readonly contractVersion: number; readonly sourceId: string; readonly locator: string; }
export interface CreativeThesisPrinciple {
  readonly principleId: string;
  readonly disposition: ThesisPrincipleDisposition;
  readonly applicabilityReason: string;
  readonly contractIdentity: { readonly principleId: string; readonly contractVersion: number; readonly projectionDigest: string };
}
export interface CreativeThesis {
  readonly schema: typeof CREATIVE_THESIS_SCHEMA;
  readonly schemaVersion: typeof CREATIVE_THESIS_VERSION;
  readonly thesisId: string;
  readonly briefDigest: string;
  readonly disposition: CreativeThesisDisposition;
  readonly exampleFree: true;
  readonly intendedExperienceMeaning: string;
  readonly perceptualEmotionalArc: readonly string[];
  readonly principles: readonly CreativeThesisPrinciple[];
  readonly tensions: readonly string[];
  readonly uncertaintiesAssumptions: readonly string[];
  readonly nonGoals: readonly string[];
  readonly hardFloors: readonly string[];
  readonly openCreativeDimensions: readonly string[];
  readonly candidateSuccessEvidence: readonly string[];
  readonly excludedAlternatives: readonly string[];
  readonly citations: readonly CreativeThesisCitation[];
  readonly unsupported: readonly { readonly requested: string; readonly reason: string }[];
  readonly formTypography?: CreativeFormTypographyPlan;
}
export type FormTypographyDisposition = 'supported' | 'historical' | 'unsupported';
export interface FormTypographyRow {
  readonly id: string;
  readonly family: 'form' | 'typography';
  readonly label: string;
  readonly disposition: FormTypographyDisposition;
  readonly sourceLocator: string;
  readonly rationale: string;
  readonly reachability: { readonly createEntryPoints: readonly string[]; readonly generatorDomains: readonly string[] };
  readonly scenarioCoverage: readonly { readonly id: string; readonly prompt: string; readonly expectedEvidence: string }[];
  readonly rendering: { readonly instruction: string; readonly cssProperties: readonly string[] };
  readonly perceptualEvidence: readonly { readonly id: string; readonly metric: string; readonly target: string }[];
  readonly boundedRevision: { readonly operator: string; readonly maxAttempts: number; readonly trigger: string };
}
export interface CreativeFormTypographyPlan {
  readonly selected: readonly { readonly rowId: string; readonly sourceLocator: string; readonly rationale: string; readonly evidenceIds: readonly string[] }[];
  readonly rationale: string;
  readonly declaredTargets: readonly { readonly rowId: string; readonly metric: string; readonly target: string }[];
  readonly boundedRevision: { readonly maxAttempts: 1; readonly operator: string; readonly trigger: string };
  readonly excluded: readonly { readonly rowId: string; readonly disposition: 'historical' | 'unsupported'; readonly reason: string }[];
}
export interface CreativeThesisIdentity { readonly thesisId: string; readonly principleId: string; readonly contractVersion: number; readonly projectionDigest: string; }
export interface ProjectionDriftReport {
  readonly drift: boolean;
  readonly expected: string;
  readonly actual: string;
  readonly expectedDigest: string;
  readonly actualDigest: string;
}
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}
