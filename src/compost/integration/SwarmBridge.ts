import type { Seed } from '../types.js';
import { SeedBank } from '../SeedBank.js';
export class SwarmBridge {
  getSeedForSwarm(_seedBank: SeedBank): Promise<string | undefined> { return Promise.resolve(undefined); }
  async getSeedsByDomain(seedBank: SeedBank, domain: string): Promise<Seed[]> { return seedBank.getByDomain(domain); }
  async getAllSeeds(seedBank: SeedBank): Promise<Seed[]> { return seedBank.getAll(); }
}
