import { writeFileAtomicSync } from '../utils/atomicWrite.js';
export function writeAtomicSync(file: string, data: string): void { writeFileAtomicSync(file, data); }
