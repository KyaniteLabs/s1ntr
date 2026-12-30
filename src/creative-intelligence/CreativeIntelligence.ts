import { isDeepStrictEqual } from 'node:util';
import { MOTION_TEMPORAL_CONTRACTS } from './temporal/MotionTemporalContracts.js';
import { CREATIVE_THESIS_SCHEMA, CREATIVE_THESIS_VERSION, MUSIC_SOUND_MANIFEST_SCHEMA, deepFreeze } from './creativeIntelligenceTypes.js';
import type { ThesisPrincipleDisposition, CreativePrincipleContract, CreativeThesisCitation, CreativeThesisPrinciple, CreativeThesis, FormTypographyRow, CreativeFormTypographyPlan, CreativeThesisIdentity } from './creativeIntelligenceTypes.js';
import { CREATIVE_PRINCIPLE_MANIFEST, FORM_TYPOGRAPHY_ROWS, COLOR_COMPOSITION_DISPOSITION_MATRIX, MUSIC_SOUND_DISPOSITION_MATRIX, principleDispositionFor, validateFormTypographyManifest, INTERACTION_A11Y_DISPOSITION_MATRIX, resolveCreativePrinciple, projectCreativePrinciple, digest, normalized, rowKey, isObject } from './creativeIntelligenceCatalog.js';
export { CREATIVE_PRINCIPLE_MANIFEST_SCHEMA, CREATIVE_PRINCIPLE_CONTRACT_SCHEMA, CREATIVE_THESIS_SCHEMA, CREATIVE_PRINCIPLE_MANIFEST_VERSION, CREATIVE_PRINCIPLE_CONTRACT_VERSION, CREATIVE_THESIS_VERSION, COLOR_COMPOSITION_MANIFEST_SCHEMA, COLOR_COMPOSITION_MANIFEST_VERSION, MUSIC_SOUND_MANIFEST_SCHEMA, MUSIC_SOUND_MANIFEST_VERSION, INTERACTION_A11Y_MANIFEST_SCHEMA, INTERACTION_A11Y_MANIFEST_VERSION, INTERACTION_A11Y_BOUNDED_REVISION_MAX } from './creativeIntelligenceTypes.js';
export type { ColorCompositionRowType, ColorCompositionDisposition, MusicSoundRowDomain, MusicSoundDisposition, MusicSoundSourceRow, MusicSoundDispositionEntry, ColorCompositionSourceRow, ColorCompositionDispositionEntry, InteractionA11yRowType, InteractionA11yDisposition, InteractionA11ySourceRow, InteractionA11yDispositionEntry, CreativePrincipleStatus, CreativeThesisDisposition, ThesisPrincipleDisposition, CreativePrincipleContract, CreativePrincipleManifest, CreativeThesisCitation, CreativeThesisPrinciple, CreativeThesis, FormTypographyDisposition, FormTypographyRow, CreativeFormTypographyPlan, CreativeThesisIdentity, ProjectionDriftReport } from './creativeIntelligenceTypes.js';
export { CREATIVE_PRINCIPLE_MANIFEST, FORM_TYPOGRAPHY_ROWS, validateCreativePrincipleContract, COLOR_COMPOSITION_SOURCE_ROWS, COLOR_COMPOSITION_DISPOSITION_MATRIX, MUSIC_SOUND_SOURCE_ROWS, MUSIC_SOUND_DISPOSITION_MATRIX, MUSIC_SOUND_SUPPORTED_CONTRACT_IDS, musicSoundDispositionFor, resolveMusicSoundContract, principleDispositionFor, validateFormTypographyManifest, INTERACTION_A11Y_SOURCE_ROWS, INTERACTION_A11Y_DISPOSITION_MATRIX, interactionAccessibilityDispositionFor, resolveCreativePrinciple, projectCreativePrinciple, detectProjectionSourceDrift, projectCreativePrincipleContract, detectProjectionDrift } from './creativeIntelligenceCatalog.js';
const UNSUPPORTED_TERMS = ['chiaroscuro', 'golden ratio', 'rule of thirds', 'symmetry', 'balance', 'unity', 'color independence', 'cognitive load', 'multi-modal input',];
const TEMPORAL_ARC_KEYWORDS = /\b(?:time[- ]based(?:.*(?:arc|evolv|stillness|release|opening|development))?|temporal arc|frame sequence|evolving over time|sample schedule|opening to release|begin(?:ning)?(?: to release)?|development (?:samples?|frames?)|release samples?|sample frames?|sample sequence|development frames?|stillness into .* release)\b/i;
const TEMPORAL_RHYTHM_KEYWORDS = /\b(?:temporal rhythm|time[- ]based(?:.*(?:pulse|beat|cadence|tick))|pulse over time|beat schedule|sample pulse|temporal cadence|motion sample sequence|steady beats?(?:.*(?:duration|over time|across))|steady (?:pulse|beat) over time|pulse across the duration|beats? that pulse|rhythm that pulses?|(?:pulse|beat|cadence).*(?:samples?|schedule|over time|duration))\b/i;
const PRINCIPLE_SELECTION_RULES: ReadonlyArray<{ readonly id: string; readonly match: RegExp; readonly source: 'manifest' | 'motion-temporal' }> = [
  { id: 'temporal-rhythm', match: TEMPORAL_RHYTHM_KEYWORDS, source: 'motion-temporal' },
  { id: 'temporal-arc', match: TEMPORAL_ARC_KEYWORDS, source: 'motion-temporal' },
  { id: 'focus-visibility', match: /\bfocus\s+visibility\b|\bfocus\s+indicator\b|\bvisible\s+focus\b|\bfocus\s+ring\b/i, source: 'manifest' },
  { id: 'focus-order', match: /\bfocus\s+order\b|\btab\s+order\b|\breading\s+order\b|\blogical\s+order\b/i, source: 'manifest' },
  { id: 'keyboard-operation', match: /\bkeyboard\s+operation\b|\bkeyboard\s+reachable\b|\bkeyboard\s+control\b|\boperable\s+via\s+keyboard\b/i, source: 'manifest' },
  { id: 'semantic-naming', match: /\bsemantic\s+naming\b|\baccessible\s+name\b|\baria-label\b|\blabelled\s+control\b/i, source: 'manifest' },
  { id: 'semantic-state', match: /\bsemantic\s+state\b|\baria-pressed\b|\baria-expanded\b|\baria-selected\b|\baria-disabled\b/i, source: 'manifest' },
  { id: 'reduced-motion', match: /\breduced\s+motion\b|\bprefers-reduced-motion\b|\bvestibular\s+safe\b|\bcalmer\s+motion\b/i, source: 'manifest' },
  { id: 'music-rhythm', match: /\b(?:music|sound|audio|strudel|tone|bpm|tempo|groove|drum|percussion)\b[\s\S]*\b(?:rhythm|beat|pulse|pattern|timing)\b|\b(?:rhythm|beat|pulse|pattern|timing)\b[\s\S]*\b(?:music|sound|audio|strudel|tone|bpm|tempo|groove|drum|percussion)\b/i, source: 'manifest' },
  { id: 'music-harmony', match: /\b(?:music|sound|audio)\b[\s\S]*\b(?:melody|chord|harmony|key|scale|voicing|arpeggio)\b|\b(?:melody|chord|voicing|arpeggio)\b/i, source: 'manifest' },
  { id: 'music-dynamics', match: /\b(?:music|sound|audio)\b[\s\S]*\b(?:dynamics|envelope|adsr|velocity|accent|amplitude)\b|\b(?:dynamics|envelope|adsr|velocity|accent|amplitude)\b/i, source: 'manifest' },
  { id: 'music-timbre', match: /\b(?:music|sound|audio)\b[\s\S]*\b(?:timbre|synth|synthesis|oscillator|waveform|spectral)\b|\b(?:timbre|synth|synthesis|oscillator|waveform|spectral)\b/i, source: 'manifest' },
  { id: 'focal-point', match: /\bfocal\s+point\b|\bcenter\s+of\s+interest\b|\bprimary\s+subject\b|\bfocal\b/i, source: 'manifest' },
  { id: 'negative-space', match: /\bnegative\s+space\b|\bbreathing\s+room\b|\bquiet\s+field\b|\bsilence\b|\bstillness\b/i, source: 'manifest' },
  { id: 'color-harmony', match: /\bcolor\s+harmony\b|\bharmonious\b|\bpalette\b/i, source: 'manifest' },
  { id: 'rhythm', match: /\brhythm\b|\bbeat\b|\bpulse\b|\balternation\b|\btemporal\s+pattern\b|\bcadence\b/i, source: 'manifest' },
  { id: 'contrast', match: /\bcontrast\b|\bjuxtaposition\b|\bdifference\b|\bseparation\b|\bopposition\b|\brelease\b/i, source: 'manifest' },
];
function selectContractForRuleId(id: string): CreativePrincipleContract | undefined {
  const manifest = CREATIVE_PRINCIPLE_MANIFEST.contracts[id];
  if (manifest) return manifest;
  const motionId = id as keyof typeof MOTION_TEMPORAL_CONTRACTS;
  return MOTION_TEMPORAL_CONTRACTS[motionId];
}
function briefText(brief: string): string {
  const value = brief.trim().replace(/\s+/g, ' ');
  if (!value) throw new Error('Creative brief must be a non-empty ordinary-language brief');
  if (/\b(?:for example|e\.g\.|for instance|such as)\b/i.test(value)) throw new Error('Creative brief must be example-free');
  return value;
}
function requestedPrinciples(brief: string, explicit: readonly string[] | undefined): string[] {
  const values = explicit ? [...explicit] : [];
  const hasRequestVerb = /\b(?:use|using|apply|applies|select|selected)\b/i.test(brief);
  const normalizedBrief = ` ${normalized(brief)} `;
  const hasMusicRow = MUSIC_SOUND_DISPOSITION_MATRIX.some((entry) => normalizedBrief.includes(` ${normalized(entry.row.name)} `));
  if (hasRequestVerb || hasMusicRow) {
    for (const term of UNSUPPORTED_TERMS) {
      const words = term.split(/\s+/);
      const allPresent = words.every((word) => {
        const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${escaped}`, 'i').test(brief);
      });
      if (allPresent) values.push(term);
    }
    const matchedRows = [...COLOR_COMPOSITION_DISPOSITION_MATRIX, ...MUSIC_SOUND_DISPOSITION_MATRIX]
      .filter((entry) => entry.disposition === 'unsupported' && (entry.row.source === MUSIC_SOUND_MANIFEST_SCHEMA || hasRequestVerb)
        && normalizedBrief.includes(` ${normalized(entry.row.name)} `))
      .sort((left, right) => normalized(right.row.name).length - normalized(left.row.name).length);
    for (const entry of matchedRows) {
      const name = normalized(entry.row.name);
      const shadowedByLongerMatch = matchedRows.some((candidate) => {
        const candidateName = normalized(candidate.row.name);
        return candidateName.length > name.length && ` ${candidateName} `.includes(` ${name} `);
      });
      if (!shadowedByLongerMatch) values.push(entry.row.name);
    }
    const matchedInteractionA11y = INTERACTION_A11Y_DISPOSITION_MATRIX
      .filter((entry) => entry.disposition !== 'supported' && normalizedBrief.includes(` ${normalized(entry.row.name)} `))
      .sort((left, right) => normalized(right.row.name).length - normalized(left.row.name).length);
    for (const entry of matchedInteractionA11y) {
      const name = normalized(entry.row.name);
      const shadowedByLongerMatch = matchedInteractionA11y.some((candidate) => {
        const candidateName = normalized(candidate.row.name);
        return candidateName.length > name.length && ` ${candidateName} `.includes(` ${name} `);
      });
      if (!shadowedByLongerMatch) values.push(entry.row.name);
    }
  }
  return [...new Set(values.map(normalized))];
}
function applicabilityReason(brief: string, contract: CreativePrincipleContract): string {
  const lower = brief.toLowerCase();
  if (/quiet|restraint|luminous|release|threshold|focus|focal|legible/.test(lower)) return contract.positiveApplicability[1];
  return contract.positiveApplicability[0];
}
function formTypographyPlan(brief: string): CreativeFormTypographyPlan {
  const lower = brief.toLowerCase();
  const selectedRows = FORM_TYPOGRAPHY_ROWS.filter((row) => row.disposition === 'supported' && (
    (row.id === 'form-visual-hierarchy' && /focal|focus|hierarchy|legible/.test(lower))
    || (row.id === 'typography-hierarchy' && /typograph|text|letter/.test(lower))
    || (row.id === 'typography-spacing' && /typograph|text|spacing|leading|tracking/.test(lower))
    || (row.id === 'form-negative-space' && /negative space|breathing room|quiet field/.test(lower))
    || (row.id === 'form-contrast' && /contrast|difference|opposition/.test(lower))
  ));
  const rows = selectedRows.length > 0 ? selectedRows : [FORM_TYPOGRAPHY_ROWS[0]];
  const selected = rows.map((row) => ({ rowId: row.id, sourceLocator: row.sourceLocator, rationale: row.rationale, evidenceIds: row.perceptualEvidence.map((item) => item.id) }));
  const declaredTargets = rows.flatMap((row) => row.perceptualEvidence.map((item) => ({ rowId: row.id, metric: item.metric, target: item.target })));
  const excludedRows = FORM_TYPOGRAPHY_ROWS.filter((row): row is FormTypographyRow & { readonly disposition: 'historical' | 'unsupported' } => row.disposition !== 'supported');
  const excluded = excludedRows.map((row) => ({ rowId: row.id, disposition: row.disposition, reason: row.rationale }));
  return deepFreeze({
    selected,
    rationale: `Selected ${rows.map((row) => row.label.toLowerCase()).join(', ')} because the ordinary-language brief requires a readable focal relationship.`,
    declaredTargets,
    boundedRevision: { maxAttempts: 1, operator: 'one render-gate blend remediation', trigger: 'render-gate whole-frame luminance verdict is washed-out, crushed, or muddy', },
    excluded,
  });
}
export interface CompileCreativeThesisOptions { readonly requestedPrinciples?: readonly string[]; }
export interface PrincipleSelection {
  readonly contract: CreativePrincipleContract;
  readonly disposition: ThesisPrincipleDisposition;
  readonly applicabilityReason: string;
  readonly projectionDigest: string;
}
function unsupportedPrincipleReason(name: string): string {
  const key = rowKey(name);
  const interaction = INTERACTION_A11Y_DISPOSITION_MATRIX.find((entry) => rowKey(entry.row.name) === key);
  if (interaction?.reason) {
    return `${interaction.disposition === 'historical' ? '[historical] ' : ''}${interaction.reason}`;
  }
  const music = MUSIC_SOUND_DISPOSITION_MATRIX.find((entry) => normalized(entry.row.name) === normalized(name));
  if (music?.reason) return music.reason;
  const disposition = principleDispositionFor(name);
  return disposition.disposition === 'unsupported' && disposition.reason
    ? disposition.reason
    : 'No canonical contract is available for this principle in the frozen manifest.';
}
export function selectPrincipleForBrief(brief: string, requested: readonly string[]): { selection?: PrincipleSelection; unsupported: { requested: string; reason: string }[] } {
  if (requested.length > 0) {
    const unsupportedEntries = requested .map((name) => normalized(name)) .filter((name) => !resolveCreativePrinciple(name)) .map((name) => ({ requested: name, reason: unsupportedPrincipleReason(name) }));
    if (unsupportedEntries.length > 0) return { unsupported: unsupportedEntries };
    const explicit = resolveCreativePrinciple(requested[0]!);
    if (explicit) {
      const projectionDigest = digest(projectCreativePrinciple(explicit));
      return { selection: { contract: explicit, disposition: 'selected', applicabilityReason: applicabilityReason(brief, explicit), projectionDigest, }, unsupported: [], };
    }
  }
  const matchedRule = PRINCIPLE_SELECTION_RULES.find((rule) => rule.match.test(brief));
  const contract = matchedRule ? selectContractForRuleId(matchedRule.id) : undefined;
  const chosen = contract ?? CREATIVE_PRINCIPLE_MANIFEST.contracts.contrast;
  const projectionDigest = digest(projectCreativePrinciple(chosen));
  const isSelected = matchedRule?.id === chosen.identity.id;
  const disposition: ThesisPrincipleDisposition = isSelected ? 'selected' : 'relevant';
  return { selection: { contract: chosen, disposition, applicabilityReason: applicabilityReason(brief, chosen), projectionDigest }, unsupported: [] };
}
export function buildThesisFor(brief: string, selection: PrincipleSelection, unsupported: { requested: string; reason: string }[]): CreativeThesis {
  const contract = selection.contract;
  const isUnsupported = unsupported.length > 0;
  const arcByDomain: Record<string, readonly string[]> = { motion: ['Open with the first samples establishing the field.', 'Progress through the declared development samples.', 'Close with the declared release samples.'], };
  const perceptualEmotionalArc = arcByDomain[contract.domain.domain] ?? ['Begin with a restrained perceptual field.', 'Make the chosen difference increasingly legible.', 'Resolve with a release that preserves the focal relationship.'];
  const principle: CreativeThesisPrinciple = {
    principleId: contract.identity.id,
    disposition: selection.disposition,
    applicabilityReason: selection.applicabilityReason,
    contractIdentity: { principleId: contract.identity.id, contractVersion: contract.schemaVersion, projectionDigest: selection.projectionDigest },
  };
  const principles: CreativeThesisPrinciple[] = isUnsupported
    ? unsupported.map((item) => ({
        principleId: item.requested,
        disposition: 'unsupported',
        applicabilityReason: item.reason,
        contractIdentity: { principleId: item.requested, contractVersion: 0, projectionDigest: '' },
      }))
    : [principle];
  const citations: CreativeThesisCitation[] = isUnsupported
    ? []
    : contract.provenance.sources.map((source) => ({ principleId: contract.identity.id, contractVersion: contract.schemaVersion, sourceId: source.id, locator: source.locator }));
  const thesisSeed = `${brief.toLowerCase()}|${contract.identity.id}|${selection.projectionDigest}|${unsupported.map((item) => item.requested).join(',')}`;
  return deepFreeze({
    schema: CREATIVE_THESIS_SCHEMA,
    schemaVersion: CREATIVE_THESIS_VERSION,
    thesisId: `thesis-${digest(thesisSeed).slice(0, 24)}`,
    briefDigest: digest(brief),
    disposition: isUnsupported ? 'unsupported' : 'supported',
    exampleFree: true,
    intendedExperienceMeaning: brief,
    perceptualEmotionalArc,
    principles,
    tensions: contract.conflictingPrinciples.length > 0 ? [`Clarity may compete with ambiguity; avoid mixing with ${contract.conflictingPrinciples.join(', ')} when meaning depends on a single declared signal.`] : ['Clarity may compete with ambiguity; keep the chosen signal legible when meaning depends on it.'],
    uncertaintiesAssumptions: ['The brief leaves medium, palette, and exact execution open.', 'The audience should perceive the chosen signal without requiring explanation.'],
    nonGoals: ['Copying a named artwork or style.', 'Treating a principle as a fixed execution recipe.'],
    hardFloors: contract.observablePerceptualEvidence.map((item) => item.description),
    openCreativeDimensions: ['medium', 'palette', 'scale', 'density', 'tempo', 'duration'],
    candidateSuccessEvidence: contract.observablePerceptualEvidence.map((item) => item.description),
    excludedAlternatives: contract.conflictingPrinciples.length > 0 ? [`A treatment dominated by ${contract.conflictingPrinciples.join(' or ')} that erases the intended signal.`] : ['A treatment that erases the intended signal.'],
    citations,
    unsupported,
    formTypography: formTypographyPlan(brief),
  });
}
export function compileCreativeThesis(ordinaryLanguageBrief: string, options: CompileCreativeThesisOptions = {}): CreativeThesis {
  const brief = briefText(ordinaryLanguageBrief);
  const requested = requestedPrinciples(brief, options.requestedPrinciples);
  const { selection, unsupported } = selectPrincipleForBrief(brief, requested);
  if (!selection) {
    return buildThesisFor(brief, {
      contract: CREATIVE_PRINCIPLE_MANIFEST.contracts.contrast,
      disposition: 'unsupported',
      applicabilityReason: unsupported[0]?.reason ?? 'No canonical contract is available.',
      projectionDigest: '',
    }, unsupported);
  }
  return buildThesisFor(brief, selection, unsupported);
}
const THESIS_FIELDS = ['schema', 'schemaVersion', 'thesisId', 'briefDigest', 'disposition', 'exampleFree', 'intendedExperienceMeaning', 'perceptualEmotionalArc', 'principles', 'tensions', 'uncertaintiesAssumptions', 'nonGoals', 'hardFloors', 'openCreativeDimensions', 'candidateSuccessEvidence', 'excludedAlternatives', 'citations', 'unsupported', 'formTypography'];
function requireNonEmptyStringArray(value: unknown, path: string, allowEmpty = false): void {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0) || value.some((item) => typeof item !== 'string' || !item.trim())) throw new Error(`Creative Thesis has invalid ${path}`);
}
function requireThesisShape(value: Record<string, unknown>): void {
  const requiredFields = THESIS_FIELDS.filter((field) => field !== 'formTypography');
  const missing = requiredFields.find((field) => !(field in value));
  if (missing) throw new Error(`Creative Thesis missing ${missing}`);
  const allowedFields = THESIS_FIELDS;
  if (Object.keys(value).some((field) => !allowedFields.includes(field))) throw new Error('Creative Thesis has an unsupported field');
  for (const field of ['thesisId', 'briefDigest', 'intendedExperienceMeaning']) if (typeof value[field] !== 'string' || !value[field].trim()) throw new Error(`Creative Thesis has invalid ${field}`);
  if (value.exampleFree !== true) throw new Error('Creative Thesis must be example-free');
  if (value.disposition !== 'supported' && value.disposition !== 'unsupported') throw new Error('Creative Thesis has an invalid disposition');
  for (const field of ['perceptualEmotionalArc', 'tensions', 'uncertaintiesAssumptions', 'nonGoals', 'hardFloors', 'openCreativeDimensions', 'candidateSuccessEvidence', 'excludedAlternatives']) requireNonEmptyStringArray(value[field], field);
  if (!Array.isArray(value.principles) || !Array.isArray(value.citations) || !Array.isArray(value.unsupported)) throw new Error('Creative Thesis has invalid collections');
}
function validateFormTypographyPlan(value: unknown): CreativeFormTypographyPlan {
  if (!isObject(value) || !Array.isArray(value.selected) || typeof value.rationale !== 'string' || !value.rationale.trim() || !Array.isArray(value.declaredTargets) || !Array.isArray(value.excluded) || !isObject(value.boundedRevision)) throw new Error('Creative Thesis has an invalid form/typography plan');
  validateFormTypographyManifest(FORM_TYPOGRAPHY_ROWS);
  const rows = new Map(FORM_TYPOGRAPHY_ROWS.map((row) => [row.id, row]));
  for (const selected of value.selected) {
    if (!isObject(selected) || typeof selected.rowId !== 'string' || !isObject(rows.get(selected.rowId)) || rows.get(selected.rowId)?.disposition !== 'supported' || selected.sourceLocator !== rows.get(selected.rowId)?.sourceLocator || typeof selected.rationale !== 'string' || !Array.isArray(selected.evidenceIds)) throw new Error('Creative Thesis selected an invalid form/typography row');
  }
  for (const excluded of value.excluded) {
    if (!isObject(excluded) || typeof excluded.rowId !== 'string' || !isObject(rows.get(excluded.rowId)) || rows.get(excluded.rowId)?.disposition === 'supported' || !['historical', 'unsupported'].includes(String(excluded.disposition)) || typeof excluded.reason !== 'string' || !excluded.reason.trim()) throw new Error('Creative Thesis entered a non-runtime form/typography row');
  }
  if (value.boundedRevision.maxAttempts !== 1 || typeof value.boundedRevision.operator !== 'string' || typeof value.boundedRevision.trigger !== 'string') throw new Error('Creative Thesis has an unbounded form/typography revision');
  return value as unknown as CreativeFormTypographyPlan;
}
function migrateCreativeThesis(value: Record<string, unknown>): Record<string, unknown> {
  if (value.formTypography !== undefined) return value;
  if (typeof value.intendedExperienceMeaning !== 'string' || !value.intendedExperienceMeaning.trim()) return value;
  return { ...value, formTypography: formTypographyPlan(value.intendedExperienceMeaning) };
}
export function validateCreativeThesis(value: unknown): CreativeThesis {
  if (!isObject(value)) throw new Error('Creative Thesis must be an object');
  if (value.schema !== CREATIVE_THESIS_SCHEMA || value.schemaVersion !== CREATIVE_THESIS_VERSION) throw new Error('Creative Thesis has an invalid schema');
  const migrated = migrateCreativeThesis(value);
  requireThesisShape(migrated);
  validateFormTypographyPlan(migrated.formTypography);
  const principles = migrated.principles as unknown[];
  const citations = migrated.citations as unknown[];
  const unsupported = migrated.unsupported as unknown[];
  for (const item of principles) {
    if (!isObject(item) || typeof item.principleId !== 'string' || !item.principleId.trim() || !isObject(item.contractIdentity) || !isObject(item)) throw new Error('Creative Thesis has an invalid principle identity');
    if (!['selected', 'relevant', 'unsupported'].includes(String(item.disposition)) || typeof item.applicabilityReason !== 'string' || !item.applicabilityReason.trim()) throw new Error('Creative Thesis has an invalid principle disposition');
    const identity = item.contractIdentity;
    if (typeof identity.principleId !== 'string' || typeof identity.contractVersion !== 'number' || typeof identity.projectionDigest !== 'string') throw new Error('Creative Thesis has an invalid contract identity');
  }
  for (const item of citations) if (!isObject(item) || typeof item.principleId !== 'string' || typeof item.sourceId !== 'string' || typeof item.locator !== 'string' || typeof item.contractVersion !== 'number') throw new Error('Creative Thesis has an invalid citation');
  for (const item of unsupported) if (!isObject(item) || typeof item.requested !== 'string' || !item.requested.trim() || typeof item.reason !== 'string' || !item.reason.trim()) throw new Error('Creative Thesis has an invalid unsupported record');
  if (migrated.disposition === 'supported' && (principles.length === 0 || unsupported.length > 0 || citations.length === 0)) throw new Error('Creative Thesis has an invalid supported disposition');
  if (migrated.disposition === 'unsupported' && (unsupported.length === 0 || citations.length > 0)) throw new Error('Creative Thesis has an invalid unsupported disposition');
  const selected = principles.find((item) => isObject(item) && item.disposition === 'selected');
  const requestedPrinciples = [...(selected && isObject(selected) ? [String(selected.principleId)] : []), ...unsupported.map((item) => String((item as Record<string, unknown>).requested)),];
  const expected = compileCreativeThesis(migrated.intendedExperienceMeaning as string, { requestedPrinciples });
  if (!isDeepStrictEqual(migrated, expected)) throw new Error('Creative Thesis does not match canonical compilation');
  return migrated as unknown as CreativeThesis;
}
export function creativeThesisIdentity(thesis: CreativeThesis): CreativeThesisIdentity {
  const validated = validateCreativeThesis(thesis);
  if (validated.disposition !== 'supported') throw new Error('Creative Thesis is unsupported and has no execution identity');
  const principle = validated.principles.find((item) => item.disposition !== 'unsupported');
  if (!principle) throw new Error('Creative Thesis has no supported principle');
  return { thesisId: validated.thesisId, principleId: principle.contractIdentity.principleId, contractVersion: principle.contractIdentity.contractVersion, projectionDigest: principle.contractIdentity.projectionDigest };
}
function htmlAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function placeHeadMetas(html: string, metas: string): string {
  if (/<head(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(/<head(\s[^>]*)?>/i, (tag) => `${tag}${metas}`);
  }
  if (/<html(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(/<html(\s[^>]*)?>/i, (tag) => `${tag}<head>${metas}</head>`);
  }
  const doctypeMatch = html.match(/<!DOCTYPE[^>]*>\s*/i);
  if (doctypeMatch && doctypeMatch.index !== undefined) {
    const end = doctypeMatch.index + doctypeMatch[0].length;
    const content = html.slice(end);
    const body = /<body(?:\s[^>]*)?>/i.test(content) ? content : `<body>${content}</body>`;
    return `${html.slice(0, end)}<html><head>${metas}</head>${body}</html>`;
  }
  if (/<body(?:\s[^>]*)?>/i.test(html)) {
    return `<html><head>${metas}</head>${html}</html>`;
  }
  return `<!DOCTYPE html><html><head>${metas}</head><body>${html}</body></html>`;
}
export function embedCreativeThesisIdentity(html: string, thesis: CreativeThesis): string {
  const validated = validateCreativeThesis(thesis);
  const identity = creativeThesisIdentity(validated);
  const attrs = `data-creative-thesis-id="${htmlAttribute(identity.thesisId)}" data-creative-principle-id="${htmlAttribute(identity.principleId)}" data-creative-contract-version="${identity.contractVersion}" data-creative-projection-digest="${htmlAttribute(identity.projectionDigest)}"`;
  const plan = validated.formTypography!;
  const rowIds = plan.selected.map((row) => row.rowId).join(',');
  const provenance = plan.selected.map((row) => `${row.rowId}=${row.sourceLocator}`).join(' | ');
  const declaredTargets = plan.declaredTargets.map((item) => `${item.metric}: ${item.target}`).join(' | ');
  const excluded = plan.excluded.map((row) => `${row.rowId}=${row.disposition}`).join(' | ');
  const metas = `<meta name="sinter-creative-thesis-id" content="${htmlAttribute(identity.thesisId)}"><meta name="sinter-creative-principle-id" content="${htmlAttribute(identity.principleId)}"><meta name="sinter-creative-contract-version" content="${identity.contractVersion}"><meta name="sinter-creative-projection-digest" content="${htmlAttribute(identity.projectionDigest)}"><meta name="sinter-form-typography-rows" content="${htmlAttribute(rowIds)}"><meta name="sinter-form-typography-provenance" content="${htmlAttribute(provenance)}"><meta name="sinter-form-typography-excluded" content="${htmlAttribute(excluded)}"><meta name="sinter-form-typography-rationale" content="${htmlAttribute(plan.rationale)}"><meta name="sinter-form-typography-declared-targets" content="${htmlAttribute(declaredTargets)}"><meta name="sinter-form-typography-revision-max" content="1">`;
  const embedded = placeHeadMetas(html, metas);
  if (/<body(?:\s[^>]*)?>/i.test(embedded)) return embedded.replace(/<body(\s[^>]*)?>/i, (tag) => tag.replace(/>$/, ` ${attrs}>`));
  if (/<html(?:\s[^>]*)?>/i.test(embedded)) return embedded.replace(/<html(\s[^>]*)?>/i, (tag) => tag.replace(/>$/, ` ${attrs}>`));
  return `<div hidden ${attrs}></div>${embedded}`;
}
export function creativeThesisPromptContext(thesis: CreativeThesis): string {
  const validated = validateCreativeThesis(thesis);
  if (validated.disposition !== 'supported') throw new Error('Creative Thesis is unsupported and cannot govern generation');
  const principle = validated.principles.find((item) => item.disposition !== 'unsupported');
  if (!principle) throw new Error('Creative Thesis has no supported principle');
  const plan = validated.formTypography!;
  return [
    'CANONICAL CREATIVE INTELLIGENCE CONTRACT (do not detach from this request):',
    `thesisId=${validated.thesisId}`,
    `principleId=${principle.contractIdentity.principleId}`,
    `contractVersion=${principle.contractIdentity.contractVersion}`,
    `projectionDigest=${principle.contractIdentity.projectionDigest}`,
    `hardFloors=${validated.hardFloors.join(' | ')}`,
    `successEvidence=${validated.candidateSuccessEvidence.join(' | ')}`,
    `formTypographyRows=${plan.selected.map((row) => row.rowId).join(',')}`,
    `formTypographyProvenance=${plan.selected.map((row) => `${row.rowId}=${row.sourceLocator}`).join(' | ')}`,
    `formTypographyRationale=${plan.rationale}`,
    `formTypographyDeclaredTargets=${plan.declaredTargets.map((item) => `${item.metric}: ${item.target}`).join(' | ')}`,
    `formTypographyRendering=${plan.selected.map((selected) => `${selected.rowId}: ${FORM_TYPOGRAPHY_ROWS.find((row) => row.id === selected.rowId)?.rendering.instruction ?? ''}`).join(' | ')}`,
    `formTypographyRevisionMax=${plan.boundedRevision.maxAttempts}`,
  ].join('\n');
}
