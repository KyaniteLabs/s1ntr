const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'y']);
function isVowel(ch: string): boolean { return VOWELS.has(ch); }
function isConsonant(ch: string): boolean { return ch >= 'a' && ch <= 'z' && !VOWELS.has(ch); }
export function countSyllables(word: string): number {
  const w = (word || '').toLowerCase().replace(/[^a-z]/g, '');
  if (w.length === 0) { return 0; }
  if (w.length === 1) { return 1; }
  let count = 0;
  let prevVowel = false;
  for (let i = 0; i < w.length; i++) {
    const current = isVowel(w[i]);
    if (current && !prevVowel) { count++; }
    prevVowel = current;
  }
  if (w.endsWith('e') && count > 1) {
    const endsWithConsonantLE = w.length >= 3 && w.endsWith('le') && isConsonant(w[w.length - 3]);
    if (!endsWithConsonantLE) { count--; }
  }
  for (let i = 1; i < w.length - 1; i++) {
    if (w[i] === 'i' && w[i + 1] === 'o') {
      if (i === 0 || !isConsonant(w[i - 1])) { count++; }
    }
  }
  return Math.max(1, count);
}
export function countLineSyllables(line: string): number {
  if (!line || line.trim().length === 0) { return 0; }
  const words = line.trim().split(/\s+/);
  let total = 0;
  for (const word of words) { total += countSyllables(word); }
  return total;
}
export interface SyllableValidationResult { valid: boolean; actual: number[]; suggestions: string[]; }
export function validateSyllableConstraint(
  lines: string[], targetSyllables: number,
): SyllableValidationResult {
  const actual: number[] = [];
  const suggestions: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const count = countLineSyllables(lines[i]);
    actual.push(count);
    if (count !== targetSyllables) {
      const diff = count - targetSyllables;
      const direction = diff > 0 ? 'too many' : 'too few';
      const absDiff = Math.abs(diff);
      let suggestion: string;
      if (diff > 0) {
        suggestion =
          `Line ${i + 1}: has ${count} syllables (${absDiff} ${direction}). ` +
          `Remove ${absDiff} syllable${absDiff > 1 ? 's' : ''} ` +
          `to reach the target of ${targetSyllables}. ` +
          `("${lines[i]}")`;
      } else {
        suggestion =
          `Line ${i + 1}: has ${count} syllables (${absDiff} ${direction}). ` +
          `Add ${absDiff} syllable${absDiff > 1 ? 's' : ''} ` +
          `to reach the target of ${targetSyllables}. ` +
          `("${lines[i]}")`;
      }
      suggestions.push(suggestion);
    }
  }
  const valid = actual.every((c) => c === targetSyllables);
  return { valid, actual, suggestions };
}
