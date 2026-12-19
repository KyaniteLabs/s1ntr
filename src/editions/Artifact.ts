import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { materialize, sha, type Edition, type Plan } from './Preservation.js';

export function artifact(dir: string) {
  const read = (name: string) => readFileSync(join(dir, name));
  const manifest = JSON.parse(read('artifact-manifest.json').toString());
  const source = read('source.txt');
  const provenance = read('provenance.txt');
  const digest = sha(source);
  if (digest !== manifest.sourceDigest || sha(provenance) !== manifest.provenanceDigest
    || sha(read('playable.html')) !== manifest.playableDigest || !Buffer.from(source.toString()).equals(source)) {
    throw new Error('Artifact integrity check failed');
  }
  const { domain, libraries = [], edition } = JSON.parse(provenance.toString()) as {
    domain: string; libraries?: string[]; edition?: Edition;
  };
  if (typeof domain !== 'string' || !Array.isArray(libraries) || libraries.some(lib => typeof lib !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/i.test(lib))) {
    throw new Error('Invalid artifact metadata');
  }
  return { dir, digest, domain, source: source.toString(), libraries, edition, family: edition?.family ?? digest };
}

export function verifyPair(parent: ReturnType<typeof artifact>, child: ReturnType<typeof artifact>) {
  if (!child.edition || child.domain !== parent.domain || !isDeepStrictEqual(child.libraries, parent.libraries)) throw new Error('Incompatible pair');
  const { replacement, family, offset, ...plan } = child.edition;
  const result = materialize({ ...parent, plan }, JSON.stringify({ replacement }));
  if (result.source !== child.source || family !== parent.family || offset !== result.edition.offset) throw new Error('Protected source mismatch');
  return plan as Plan;
}
