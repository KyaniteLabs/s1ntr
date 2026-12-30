import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import type { RawByteData } from './types.js';
const BASE64_MAX_SIZE = 100 * 1024;
const HEX_FULL_MAX_SIZE = 50 * 1024;
const HEX_CHUNK_SIZE = 256;
export class RawByteProcessor {
  static async process(filePath: string): Promise<RawByteData> {
    const buffer = await fs.readFile(filePath);
    const size = buffer.length;
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const headerSlice = buffer.subarray(0, Math.min(4096, size));
    const headerHex = headerSlice.toString('hex');
    const tailStart = Math.max(0, size - 4096);
    const tailSlice = buffer.subarray(tailStart, size);
    const tailHex = tailSlice.toString('hex');
    const hexChunks = size < HEX_FULL_MAX_SIZE ? this.chunkHex(buffer.toString('hex'), HEX_CHUNK_SIZE) : [];
    const base64 = size < BASE64_MAX_SIZE ? buffer.toString('base64') : null;
    return { headerHex, tailHex, sha256, size, hexChunks, base64 };
  }
  static async getBase64(filePath: string): Promise<string | null> {
    const buffer = await fs.readFile(filePath);
    if (buffer.length >= BASE64_MAX_SIZE) return null;
    return buffer.toString('base64');
  }
  static chunkHex(hexString: string, chunkSize: number = HEX_CHUNK_SIZE): string[] {
    if (hexString.length === 0) return [];
    const chunks: string[] = [];
    for (let i = 0; i < hexString.length; i += chunkSize) { chunks.push(hexString.slice(i, i + chunkSize)); }
    return chunks;
  }
}
