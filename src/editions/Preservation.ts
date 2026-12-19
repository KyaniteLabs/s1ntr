import { createHash } from 'node:crypto';
import { readEngineChoice, renderNbeFromChoice, validateNbeSettings } from '../generators/nbe/NbeSettings.js';
import { applySlot, validateSlot, type Slot } from './Slot.js';
import type { Vote } from './Calibration.js';

export const sha = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex');
export const axes = ['color', 'tempo', 'density', 'contrast', 'scale', 'motion', 'timbre', 'wording', 'volume', 'texture'] as const;
export interface Plan {
  sourceDigest: string;
  request: string;
  slot: Slot;
  axis: typeof axes[number];
  direction: Vote['direction'];
}
export interface Preservation {
  plan: Plan;
  source: string;
  domain: string;
  family: string;
  libraries: string[];
}
export interface Edition extends Plan {
  family: string;
  replacement: string;
  offset: number;
}

export function editable(source: string, domain: string) {
  if (domain !== 'nbe') return { text: source, render: (s: string) => s };
  // NBE embeds the same values in several derived structures. Edit the canonical
  // parameters and prove the untouched page can be reconstructed before proceeding.
  const record = readEngineChoice(source);
  const prompt = source.match(/^ {2}var PROMPT = (".*");$/m)?.[1];
  if (!record || !prompt) throw new Error('Missing NBE choice or prompt');
  const text = JSON.stringify({ ...record.settings as object, reason: record.reason });
  const render = (s: string) => {
    const choice = validateNbeSettings(JSON.parse(s));
    if (JSON.stringify({ ...choice.settings, reason: choice.reason }) !== s) throw new Error('NBE would adjust settings');
    if (choice.clamped.length || choice.defaulted.length) throw new Error('NBE would substitute settings');
    return renderNbeFromChoice(JSON.parse(prompt), choice);
  };
  if (render(text) !== source) throw new Error('Noncanonical NBE page');
  return { text, render };
}

export function checkPlan(edit: Preservation) {
  const { plan, domain, source, family } = edit;
  if (!plan || plan.sourceDigest !== sha(source) || !/^[a-f0-9]{64}$/.test(family)) throw new Error('Stale source or invalid family');
  if (typeof plan.request !== 'string' || !plan.request.trim() || plan.request.length > 1500
    || !axes.includes(plan.axis) || !['increase', 'decrease', 'change'].includes(plan.direction)
    || !plan.slot || Object.keys(plan).some(k => !['request','sourceDigest','slot','axis','direction'].includes(k))
    || Object.keys(plan.slot).some(k => !['kind','find','occurrence','min','max','exact'].includes(k))) throw new Error('Invalid edit plan');
  const slot = plan.slot;
  if (['text','word'].includes(slot.kind) && !['ascii','textgen'].includes(domain)) throw new Error('Use numeric or color slots in executable media');
  const { text, render } = editable(source, domain);
  const offset = validateSlot(text, slot);
  if (slot.exact !== undefined) render(applySlot(text, slot, slot.exact));
  return { text, render, offset };
}

export function editPrompt(edit: Preservation) {
  const { text, offset } = checkPlan(edit);
  return JSON.stringify({ medium: edit.domain, ...edit.plan, targetOffset: offset,
    quotedContext: text.slice(Math.max(0, offset - 800), offset + edit.plan.slot.find.length + 800),
    contextOffset: Math.max(0, offset - 800) });
}

export function materialize(edit: Preservation, raw: string): { source: string; edition: Edition } {
  const reply = JSON.parse(raw);
  if (!reply || Object.keys(reply).length !== 1 || typeof reply.replacement !== 'string') throw new Error('Expected only a replacement string');
  const { text, offset, render } = checkPlan(edit);
  const { replacement } = reply;
  const source = render(applySlot(text, edit.plan.slot, replacement));
  if (source === edit.source
    || Buffer.from(source).toString() !== source) throw new Error('Invalid edited bytes');
  return { source, edition: { ...edit.plan, replacement, family: edit.family, offset } };
}
