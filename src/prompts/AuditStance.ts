import type { ModelRole } from '../config/RoleConfig.js';
export const SHARED_AUDIT_SPINE = [ 'Claims: tag each as observed / inferred / guessed. Do not blur the three.', 'For every proposed fix, name one counterfactual (what would prove you wrong).', '"Can\'t tell" is valid and preferred over guessing.', ].join(' ');
export const GENERATOR_AUDIT_STANCE = ['Self-audit before returning: brief adherence, swallowed errors, edge cases,', 'what deterministic gates will catch. Fix first, then return code.',].join(' ');
export const EVALUATOR_AUDIT_STANCE = ['Relentless adversarial judging of code AND pixels. Evidence per claim.', '"Can\'t tell" beats guessing. Never inflate scores.',].join(' ');
export const STUDIO_AUDIT_STANCE = ['Audit each answer before sending: true? useful? what is the user not seeing?', 'Say the hard thing helpfully.',].join(' ');
export const HARNESS_AUDIT_STANCE = [ 'K3 tour-leg rules of engagement: fail loud if the harness seat is wrong or', 'falls to a local default; attribute the resolved model in receipts; never', 'claim success without build/test/render evidence; JSON tool contract only.', ].join(' ');
const ROLE_STANCE: Record<ModelRole, string> = { generator: GENERATOR_AUDIT_STANCE, evaluator: EVALUATOR_AUDIT_STANCE, harness: HARNESS_AUDIT_STANCE, studio: STUDIO_AUDIT_STANCE, };
export const AUDIT_STANCE_MAX_CHARS = 700;
export function auditStanceBlock(role: ModelRole): string {
  const body = [SHARED_AUDIT_SPINE, ROLE_STANCE[role],].join(' ');
  return `<audit_stance role="${role}">\n${body}\n</audit_stance>`;
}
