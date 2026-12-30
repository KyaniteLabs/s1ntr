import { createHash } from 'node:crypto';
import type { EntropyResult } from './types.js';
export const SEED_HEX_DIGITS = 13;
export class EntropyCompressor {
  compress(input: string, rounds = 4): Pick<EntropyResult, 'seed' | 'seedHex' | 'phrase' | 'hashChain'> {
    if (typeof rounds !== 'number' || rounds <= 0 || !Number.isInteger(rounds)) { throw new Error('rounds must be a positive integer'); }
    let current = input;
    const hashChain: string[] = [];
    for (let round = 0; round < rounds; round++) {
      const stride = (current.length % 5) + 2;
      const truncated = current.split('').filter((_, i) => i % stride === 0).join('');
      const reduced = truncated.split('').map(ch => { const code = ch.charCodeAt(0) & 0x0f; return code.toString(16); }).join('');
      const hash = createHash('sha256').update(current).update('\u0000').update(reduced).digest('hex');
      hashChain.push(hash);
      current = hash;
    }
    const finalHash = hashChain[hashChain.length - 1];
    const seedHex = finalHash.slice(0, SEED_HEX_DIGITS);
    const seed = parseInt(seedHex, 16);
    const phrase = this.hashToPhrase(finalHash);
    return { seed, seedHex, phrase, hashChain };
  }
  private hashToPhrase(hash: string): string {
    const words = ['null', 'void', 'ash', 'ember', 'spark', 'flare', 'nova', 'nebula', 'dust', 'grain', 'seed', 'root', 'branch', 'canopy', 'forest', 'world',];
    const chunks: string[] = [];
    for (let i = 0; i < 16; i += 4) {
      const n = parseInt(hash.slice(i, i + 4), 16);
      chunks.push(words[n % words.length]);
    }
    return chunks.join(' ');
  }
}
