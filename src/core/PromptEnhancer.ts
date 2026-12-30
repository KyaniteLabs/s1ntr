import { SeedBank } from '../compost/SeedBank.js';
import { mergeConfig as mergeCompostConfig } from '../compost/defaults.js';
import { generatorRegistry } from '../generators/GeneratorRegistry.js';
import { ArchiveLearning } from '../learning/index.js';
import { Logger } from '../utils/Logger.js';
import { formatSeedForPrompt } from './lir/LIRPromptFormatter.js';
import type { NormalizedLoopOptions } from './LoopConfig.js';
export async function enhancePrompt(
  usedPrompt: string,
  loadedPrompt: string,
  options: NormalizedLoopOptions,
  archiveLearning: ArchiveLearning | null,
  compostMaterials?: import('../compost/types.js').GenerationMaterials,
  intuitionHint?: string
): Promise<string> {
  let enhanced = usedPrompt;
  try {
    const seed = compostMaterials?.seeds?.[0] ?? await (async () => { const compostConfig = mergeCompostConfig(); const seedBank = new SeedBank(compostConfig); return seedBank.getRandomSeed(); })();
    if (seed) { enhanced += '\n\n---\nCreative seed from compost:\n' + formatSeedForPrompt(seed, 500); }
  } catch (err) { Logger.warn('RalphLoop', 'Compost seed injection failed:', err); }
  try {
    const allDNA = generatorRegistry.getAllDNA();
    if (allDNA.size > 0) {
      const dispatchedDNA = generatorRegistry.dispatch(loadedPrompt);
      const matchedDomain = dispatchedDNA?.entry?.name;
      if (matchedDomain) {
        const dna = generatorRegistry.getDNA(matchedDomain);
        if (dna && dna.coreLogic) {
          enhanced += '\n\n---\nDomain knowledge from compost DNA:\n' +
            `Core pattern: ${dna.coreLogic}\n` +
            (dna.prompts?.length > 0 ? `Example prompt: ${dna.prompts[0]}\n` : '');
        }
      }
      if (!dispatchedDNA || dispatchedDNA.confidence < 0.7) {
        for (const [domain, dna] of allDNA) {
          const promptLower = loadedPrompt.toLowerCase();
          if (promptLower.includes(domain.toLowerCase()) && dna.coreLogic) {
            enhanced += '\n\n---\nCompost DNA for "' + domain + '":\n' +
              `Core pattern: ${dna.coreLogic}\n`;
            break;
          }
        }
      }
    }
  } catch (err) { Logger.warn('RalphLoop', 'Compost DNA injection failed:', err); }
  if (archiveLearning) {
    try {
      const archiveEnhanced = archiveLearning.buildEnhancedPrompt(enhanced, options.collabDomain || 'p5');
      if (archiveEnhanced !== enhanced) { enhanced = archiveEnhanced; }
    } catch (err) { Logger.warn('RalphLoop', 'Archive learning injection failed:', err); }
  }
  if (intuitionHint) { enhanced += '\n\n---\nIntuition hint (advisory): ' + intuitionHint; }
  return enhanced;
}
