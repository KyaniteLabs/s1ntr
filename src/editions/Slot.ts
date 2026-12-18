export interface Slot {
  find: string;
  kind: "color" | "number" | "word" | "text";
  occurrence?: number;
  min?: number;
  max?: number;
  exact?: string;
}

const MAX_TEXT_LENGTH = 140;
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const WORD = /^\p{L}[\p{L}\p{M}\p{N}_]*$/u;
const UNSAFE_TEXT = /['"`<>&]|\$\{/;
const NUM_NEIGHBOR = /[\p{L}\p{N}_.$]/u;

function fail(message: string): never {
  throw new Error(message);
}

function occurrences(source: string, find: string): number[] {
  const starts: number[] = [];
  for (let from = 0; from <= source.length - find.length; ) {
    const start = source.indexOf(find, from);
    if (start < 0) break;
    starts.push(start);
    from = start + 1;
  }
  return starts;
}

function wholeNumber(source: string, start: number, value: string): boolean {
  const end = start + value.length;
  const before = start > 0 ? source[start - 1] : "";
  const after = end < source.length ? source[end] : "";
  if ((before && NUM_NEIGHBOR.test(before)) || (after && NUM_NEIGHBOR.test(after))) return false;
  if (before === "+" || before === "-") {
    const prior = start > 1 ? source[start - 2] : "";
    if (/[eE]/.test(prior) && /[0-9.]/.test(source[start - 3] ?? '')) return false;
    return Boolean(prior) && NUM_NEIGHBOR.test(prior);
  }
  return true;
}

function numericShape(value: string): boolean {
  return NUMBER.test(value) && Number.isFinite(Number(value));
}

function targetShape(value: string, slot: Slot): boolean {
  switch (slot.kind) {
    case "color": return COLOR.test(value);
    case "number": return numericShape(value);
    case "word": return WORD.test(value);
    case "text": return value.length <= MAX_TEXT_LENGTH && !UNSAFE_TEXT.test(value);
    default: return false;
  }
}

function replacementShape(value: string, slot: Slot): boolean {
  if (!value.length || value.length > MAX_TEXT_LENGTH) return false;
  if (slot.kind === "color") return COLOR.test(value) && value.length === slot.find.length;
  if (slot.kind === "number") {
    if (!numericShape(value)) return false;
    const n = Number(value);
    if (slot.min !== undefined && (!Number.isFinite(slot.min) || n < slot.min)) return false;
    if (slot.max !== undefined && (!Number.isFinite(slot.max) || n > slot.max)) return false;
    return true;
  }
  if (slot.kind === "word") return WORD.test(value);
  if (slot.kind === "text") return !UNSAFE_TEXT.test(value);
  return false;
}

export function validateSlot(source: string, slot: Slot): number {
  if (typeof source !== "string") fail("source must be a string");
  if (typeof slot.find !== "string" || slot.find.length === 0) fail("slot.find must be non-empty");
  if (CONTROL.test(slot.find)) fail("slot.find contains control characters");
  if (slot.occurrence !== undefined && (!Number.isInteger(slot.occurrence) || slot.occurrence < 1)) {
    fail("slot.occurrence must be a positive integer");
  }
  if (slot.find.length > MAX_TEXT_LENGTH) fail('slot target has invalid shape for kind');
  if (slot.exact !== undefined && typeof slot.exact !== 'string') fail('Invalid slot');
  if (slot.min !== undefined || slot.max !== undefined) {
    if (slot.kind !== 'number' || ![slot.min, slot.max].every(n => n === undefined || Number.isFinite(n))
        || (slot.min !== undefined && slot.max !== undefined && slot.max < slot.min)) fail('Invalid bounds');
  }
  const starts = occurrences(source, slot.find);
  if (slot.occurrence === undefined) {
    if (starts.length === 0) fail("slot.find was not found");
    if (starts.length > 1) fail("slot.find is ambiguous; provide occurrence");
  } else if (slot.occurrence > starts.length) {
    fail("slot occurrence was not found");
  }
  const start = starts[(slot.occurrence ?? 1) - 1] ?? fail("slot.find was not found");
  if (!targetShape(slot.find, slot)) fail("slot target has invalid shape for kind");
  if (slot.kind === "number" && !wholeNumber(source, start, slot.find)) {
    fail("numeric target must be a whole token");
  }
  const end = start + slot.find.length;
  if (slot.kind === 'color' && (source[start-1] === '#' || /[a-f0-9]/i.test(source[end] ?? ''))) fail('Partial color');
  if (slot.kind === 'word' && (/[\p{L}\p{M}\p{N}_]$/u.test(source.slice(0, start))
      || /^[\p{L}\p{M}\p{N}_]/u.test(source.slice(end)))) fail('Partial word');
  return start;
}

export function applySlot(source: string, slot: Slot, replacement: string): string {
  const start = validateSlot(source, slot);
  const end = start + slot.find.length;
  if (typeof replacement !== "string") fail("replacement must be a string");
  if (CONTROL.test(replacement)) fail("replacement contains control characters");
  if (slot.exact !== undefined && replacement !== slot.exact) fail("replacement does not match exact");
  if (replacement === source.slice(start, end)) fail("replacement is a no-op");
  if (!replacementShape(replacement, slot)) fail("replacement has invalid shape for kind");
  return source.slice(0, start) + replacement + source.slice(end);
}
