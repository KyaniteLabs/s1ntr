const SPELLING_VOWEL_PATTERNS: ReadonlyArray<{ readonly pattern: string; readonly group: string; }> = [
  { pattern: 'ought$', group: 'a' },
  { pattern: 'augh$', group: 'a' },
  { pattern: 'ough$', group: 'o' }, // rough/tough -> actually 'u' sound but group 'o' is close enough
  { pattern: 'awn$', group: 'a' },
  { pattern: 'aw$', group: 'a' },
  { pattern: 'all$', group: 'a' },
  { pattern: 'alk$', group: 'a' },
  { pattern: 'alm$', group: 'a' },
  { pattern: 'ar$', group: 'a' },
  { pattern: 'ard$', group: 'a' },
  { pattern: 'arge$', group: 'a' },
  { pattern: 'ast$', group: 'a' },
  { pattern: 'ance$', group: 'a' },
  { pattern: 'and$', group: 'a' },
  { pattern: 'ang$', group: 'a' },
  { pattern: 'ank$', group: 'a' },
  { pattern: 'atch$', group: 'a' },
  { pattern: 'ath$', group: 'a' },
  { pattern: 'ay$', group: 'a' },
  { pattern: 'ear$', group: 'e' },
  { pattern: 'eer$', group: 'e' },
  { pattern: 'er$', group: 'e' },
  { pattern: 'err$', group: 'e' },
  { pattern: 'ern$', group: 'e' },
  { pattern: 'erve$', group: 'e' },
  { pattern: 'ell$', group: 'e' },
  { pattern: 'eld$', group: 'e' },
  { pattern: 'elm$', group: 'e' },
  { pattern: 'empt$', group: 'e' },
  { pattern: 'end$', group: 'e' },
  { pattern: 'ent$', group: 'e' },
  { pattern: 'est$', group: 'e' },
  { pattern: 'ess$', group: 'e' },
  { pattern: 'ed$', group: 'e' },
  { pattern: 'eg$', group: 'e' },
  { pattern: 'eck$', group: 'e' },
  { pattern: 'ept$', group: 'e' },
  { pattern: 'ect$', group: 'e' },
  { pattern: 'ead$', group: 'e' },
  { pattern: 'eal$', group: 'e' },
  { pattern: 'ean$', group: 'e' },
  { pattern: 'eam$', group: 'e' },
  { pattern: 'ease$', group: 'e' },
  { pattern: 'eat$', group: 'e' },
  { pattern: 'ee$', group: 'e' },
  { pattern: 'eep$', group: 'e' },
  { pattern: 'eel$', group: 'e' },
  { pattern: 'een$', group: 'e' },
  { pattern: 'eer$', group: 'e' },
  { pattern: 'eet$', group: 'e' },
  { pattern: 'eve$', group: 'e' },
  { pattern: 'igh$', group: 'i' },
  { pattern: 'ign$', group: 'i' },
  { pattern: 'ind$', group: 'i' },
  { pattern: 'ild$', group: 'i' },
  { pattern: 'ire$', group: 'i' },
  { pattern: 'irk$', group: 'i' },
  { pattern: 'irt$', group: 'i' },
  { pattern: 'ise$', group: 'i' },
  { pattern: 'ize$', group: 'i' },
  { pattern: 'ice$', group: 'i' },
  { pattern: 'ide$', group: 'i' },
  { pattern: 'ife$', group: 'i' },
  { pattern: 'ike$', group: 'i' },
  { pattern: 'ile$', group: 'i' },
  { pattern: 'ime$', group: 'i' },
  { pattern: 'ine$', group: 'i' },
  { pattern: 'ipe$', group: 'i' },
  { pattern: 'ire$', group: 'i' },
  { pattern: 'ise$', group: 'i' },
  { pattern: 'ite$', group: 'i' },
  { pattern: 'ive$', group: 'i' },
  { pattern: 'in$', group: 'i' },
  { pattern: 'ing$', group: 'i' },
  { pattern: 'ink$', group: 'i' },
  { pattern: 'int$', group: 'i' },
  { pattern: 'ip$', group: 'i' },
  { pattern: 'it$', group: 'i' },
  { pattern: 'ick$', group: 'i' },
  { pattern: 'ill$', group: 'i' },
  { pattern: 'iss$', group: 'i' },
  { pattern: 'ist$', group: 'i' },
  { pattern: 'ix$', group: 'i' },
  { pattern: 'oar$', group: 'o' },
  { pattern: 'oast$', group: 'o' },
  { pattern: 'oat$', group: 'o' },
  { pattern: 'oak$', group: 'o' },
  { pattern: 'oal$', group: 'o' },
  { pattern: 'oan$', group: 'o' },
  { pattern: 'oam$', group: 'o' },
  { pattern: 'oap$', group: 'o' },
  { pattern: 'oar$', group: 'o' },
  { pattern: 'oath$', group: 'o' },
  { pattern: 'oing$', group: 'o' },
  { pattern: 'oil$', group: 'o' },
  { pattern: 'oin$', group: 'o' },
  { pattern: 'oist$', group: 'o' },
  { pattern: 'oice$', group: 'o' },
  { pattern: 'oint$', group: 'o' },
  { pattern: 'old$', group: 'o' },
  { pattern: 'olk$', group: 'o' },
  { pattern: 'oll$', group: 'o' },
  { pattern: 'olt$', group: 'o' },
  { pattern: 'omb$', group: 'o' },
  { pattern: 'ome$', group: 'o' },
  { pattern: 'on$', group: 'o' },
  { pattern: 'ong$', group: 'o' },
  { pattern: 'oop$', group: 'o' },
  { pattern: 'oot$', group: 'o' },
  { pattern: 'oose$', group: 'o' },
  { pattern: 'ord$', group: 'o' },
  { pattern: 'ore$', group: 'o' },
  { pattern: 'orn$', group: 'o' },
  { pattern: 'ort$', group: 'o' },
  { pattern: 'ose$', group: 'o' },
  { pattern: 'ost$', group: 'o' },
  { pattern: 'oth$', group: 'o' },
  { pattern: 'ou$', group: 'o' },
  { pattern: 'oud$', group: 'o' },
  { pattern: 'oun$', group: 'o' },
  { pattern: 'ound$', group: 'o' },
  { pattern: 'ount$', group: 'o' },
  { pattern: 'our$', group: 'o' },
  { pattern: 'out$', group: 'o' },
  { pattern: 'ouse$', group: 'o' },
  { pattern: 'outh$', group: 'o' },
  { pattern: 'ow$', group: 'o' },
  { pattern: 'own$', group: 'o' },
  { pattern: 'oy$', group: 'o' },
  { pattern: 'oys$', group: 'o' },
  { pattern: 'oked$', group: 'o' },
  { pattern: 'okes$', group: 'o' },
  { pattern: 'ube$', group: 'u' },
  { pattern: 'uch$', group: 'u' },
  { pattern: 'ude$', group: 'u' },
  { pattern: 'ue$', group: 'u' },
  { pattern: 'uge$', group: 'u' },
  { pattern: 'ule$', group: 'u' },
  { pattern: 'ume$', group: 'u' },
  { pattern: 'un$', group: 'u' },
  { pattern: 'ung$', group: 'u' },
  { pattern: 'unk$', group: 'u' },
  { pattern: 'unt$', group: 'u' },
  { pattern: 'up$', group: 'u' },
  { pattern: 'ur$', group: 'u' },
  { pattern: 'urn$', group: 'u' },
  { pattern: 'urt$', group: 'u' },
  { pattern: 'use$', group: 'u' },
  { pattern: 'ush$', group: 'u' },
  { pattern: 'usk$', group: 'u' },
  { pattern: 'ust$', group: 'u' },
  { pattern: 'ute$', group: 'u' },
  { pattern: 'ooth$', group: 'u' },
  { pattern: 'ood$', group: 'u' },
  { pattern: 'ook$', group: 'u' },
  { pattern: 'ool$', group: 'u' },
  { pattern: 'oom$', group: 'u' },
  { pattern: 'oon$', group: 'u' },
  { pattern: 'oop$', group: 'u' },
  { pattern: 'oot$', group: 'u' },
  { pattern: 'oose$', group: 'u' },
];
export type RhymeType = 'perfect' | 'slant' | 'none';
export interface RhymeResult { type: RhymeType; score: number; }
interface PhoneticTail { vowelGroup: string; finalConsonants: string; }
function lastWord(text: string): string {
  const trimmed = text.trim().toLowerCase();
  const match = trimmed.match(/[a-z]+(?=[^a-z]*$)/);
  return match ? match[0] : trimmed.replace(/[^a-z]/g, '');
}
function extractPhoneticTail(word: string): PhoneticTail {
  const w = word.toLowerCase();
  for (const { pattern, group } of SPELLING_VOWEL_PATTERNS) {
    if (new RegExp(pattern).test(w)) {
      const tailMatch = w.match(/([bcdfghjklmnpqrstvwxyz]+)$/);
      return { vowelGroup: group, finalConsonants: tailMatch ? tailMatch[1] : '', };
    }
  }
  const lastVowelMatch = w.match(
    /([aeiou]+)(?=[bcdfghjklmnpqrstvwxyz]*$)/,
  );
  const vowelLetter = lastVowelMatch ? lastVowelMatch[1].slice(-1) : '';
  const consonantMatch = w.match(/([bcdfghjklmnpqrstvwxyz]+)$/);
  return { vowelGroup: vowelLetter || 'a', finalConsonants: consonantMatch ? consonantMatch[1] : '', };
}
export function classifyRhyme(word1: string, word2: string): RhymeResult {
  const tail1 = extractPhoneticTail(lastWord(word1));
  const tail2 = extractPhoneticTail(lastWord(word2));
  if (word1.toLowerCase() === word2.toLowerCase()) { return { type: 'none', score: 0.0 }; }
  const vowelMatch = tail1.vowelGroup === tail2.vowelGroup;
  const consonantMatch = tail1.finalConsonants === tail2.finalConsonants && tail1.finalConsonants.length > 0;
  if (vowelMatch && consonantMatch) { return { type: 'perfect', score: 1.0 }; }
  if (vowelMatch) { return { type: 'slant', score: 0.7 }; }
  return { type: 'none', score: 0.0 };
}
export function getRhymeScore(lines: string[]): number {
  const words = lines .map((line) => lastWord(line)) .filter((w) => w.length > 0);
  if (words.length < 2) { return 0.0; }
  let totalScore = 0;
  let pairCount = 0;
  for (let i = 0; i < words.length - 1; i++) {
    const { score } = classifyRhyme(words[i], words[i + 1]);
    totalScore += score;
    pairCount++;
  }
  for (let i = 0; i < words.length - 2; i += 2) {
    const { score } = classifyRhyme(words[i], words[i + 2]);
    totalScore += score;
    pairCount++;
  }
  return pairCount > 0 ? totalScore / pairCount : 0.0;
}
