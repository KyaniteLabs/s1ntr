import { generatorRegistry } from '../generators/GeneratorRegistry.js';
import { registerAllGenerators } from '../generators/registerGenerators.js';
import { Domain, normalizeDomain } from '../types/domains.js';
const ENTRY_TO_DOMAIN: Record<string, Domain> = {
  shader: Domain.GLSL,
  three: Domain.THREE,
  hydra: Domain.HYDRA,
  tone: Domain.TONE,
  strudel: Domain.STRUDEL,
  ascii: Domain.ASCII,
  kinetic: Domain.KINETIC,
  p5: Domain.P5,
  freeform: Domain.FREEFORM,
  custom: Domain.FREEFORM,
  blender: Domain.BLENDER,
  nbe: Domain.NBE,
};
export async function detectPromptDomain(
  prompt: string, minConfidence = 0.6,
): Promise<Domain | undefined> {
  await registerAllGenerators();
  const dispatched = generatorRegistry.dispatch(prompt);
  if (!dispatched || dispatched.confidence < minConfidence) return undefined;
  const name = dispatched.entry.name;
  return ENTRY_TO_DOMAIN[name] ?? normalizeDomain(name);
}
