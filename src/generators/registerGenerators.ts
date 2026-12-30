import { generatorRegistry, GeneratorEntry, type GeneratorResult } from './GeneratorRegistry.js';
import type { TierBasedGenerator } from './TierBasedGenerator.js';
async function generateWithFitnessMetadata(
  generator: TierBasedGenerator, generate: () => Promise<string>,
): Promise<GeneratorResult> {
  const code = await generate();
  return { code, ...generator.getLastFitnessMetadata() };
}
import { pluginLoader } from '../plugins/PluginLoader.js';
import { Logger } from '../utils/Logger.js';
const shaderConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/ray\s*march|sdf|fragment/.test(lower)) return 0.9;
  if (/shader|glsl/.test(lower)) return 0.7;
  return 0;
};
const threeConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (!/target creative domain:\s*three/.test(lower) && /\b(do not|don't|dont|never|avoid)\b[^.\n]*(three\.js|threejs|\bthree\b)/.test(lower)) return 0;
  if (/three\.js|threejs|\bthree\b/.test(lower)) return 0.95;
  if (/\b3d\b.*\b(scene|cube|sphere|model|mesh|geometry|import|webgl|camera|light|rotation|composition|depth)/.test(lower)) return 0.90;
  if (/\b3d\b|webgl/.test(lower)) return 0.75;
  return 0;
};
const htmlConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/\bnet\.?art\b|\bweb\s+art\b|\bhypertext\s+(?:art|poem|fiction|garden)\b|\bdom\s+(?:art|sculpture|installation)\b|\bcss\s+(?:art|sculpture|painting|architecture)\b/.test(lower)) return 0.95;
  if (/\bhtml\b|\bcss\b|\bwebpage\b|\binteractive\s+(?:poem|zine|garden|altar|observatory|specimen|installation)\b/.test(lower)) return 0.90;
  if (/\bweb\s+(?:piece|experience|canvas|experiment)\b/.test(lower)) return 0.75;
  return 0;
};
const datavizConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (!/target creative domain:\s*dataviz/.test(lower) && /\b(do not|don't|dont|never|avoid)\b[^.\n]*(d3|chart|visualization|dataviz)/.test(lower)) return 0;
  if (/\bd3(?:\.js)?\b|\bdata\s*viz\b|\bdata\s+visuali[sz]ation\b/.test(lower)) return 0.97;
  if (/\b(bar|line|scatter|pie|donut|area|bubble)\s+chart\b|\bhistogram\b|\bnetwork\s+graph\b|\bforce\s+graph\b|\btreemap\b|\bheatmap\b|\bchord\s+diagram\b|\bsankey\b/.test(lower)) return 0.96;
  if (/\bchart\b|\bplot\b|\bgraph\b(?!ic)|\bvisuali[sz]ation\b|\bvisuali[sz]e\s+data\b/.test(lower)) return 0.9;
  return 0;
};
const customConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/target creative domain:\s*(?:custom|meta)\b/.test(lower)) return 0.99;
  if (/\b(custom|arbitrary|invent(?:ed)?|made[-\s]?up|novel)\s+(creative\s+)?(domain|medium)\b/.test(lower)) return 0.95;
  if (/\b(any|some)\s+medium\b/.test(lower)) return 0.95;
  if (/\binvent\s+a\s+medium\b|\bmake\s+up\s+a\b|\ba\s+medium\s+where\b|\bmeta[-\s]?generator\b|\bcustom[-\s]?domain\b/.test(lower)) return 0.95;
  return 0;
};
const blenderConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/target creative domain:\s*blender\b/.test(lower)) return 0.99;
  if (/\bbpy\b|\bblender\s+(?:scene|render|python|script|3d|file)\b|\b(?:in|with|using|for)\s+blender\b/.test(lower)) return 0.95;
  return 0;
};
const svgConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (!/target creative domain:\s*svg/.test(lower) && /\b(do not|don't|dont|never|avoid)\b[^.\n]*(svg|vector)/.test(lower)) return 0;
  if (/\bsvg\b|scalable\s+vector|vector\s+(logo|icon|diagram|art|asset)/.test(lower)) return 0.95;
  if (/\b(logo|icon|diagram|flowchart|laser|cutfile|cut\s*file|cnc|toolpath|sticker|decal)\b/.test(lower)) return 0.85;
  if (/\bvector\b|\billustration\b.*\bpaths?\b/.test(lower)) return 0.75;
  return 0;
};
const asciiConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/\bascii\s*art\b/.test(lower)) return 0.95;
  if (/\bascii\b/.test(lower)) return 0.90;
  if (/text\s*art|character\s*art|glyph|symbol.*art/.test(lower)) return 0.75;
  if (/\bart\b.*\btext\b|\btext\b.*\bpattern/.test(lower)) return 0.65;
  return 0;
};
const textgenConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/\bconcrete\s+poetry\b|\bword\s+art\b|\btypographic\s+art\b/.test(lower)) return 0.95;
  if (/\btext\s+generative\b|\bexperimental\s+poetry\b/.test(lower)) return 0.95;
  if (/\bpoem\b|\bpoetry\b.*\b(visual|shape|form)\b/.test(lower)) return 0.90;
  if (/\bwords\b.*\b(arranged|scattered|cascade|flow|drip)\b/.test(lower)) return 0.90;
  if (/\btypography\b.*\b(experimental|creative|art)\b/.test(lower)) return 0.85;
  if (/\btext\s+(only|based)\s+(art|composition)\b/.test(lower)) return 0.80;
  if (/\bletters?\b.*\b(form|shape|pattern)\b/.test(lower)) return 0.75;
  if (/\bascii\b/.test(lower)) return 0;
  return 0;
};
const kineticConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/\bkinetic\s+(typography|type|text|css)\b|\bcss\s+kinetic\b/.test(lower)) return 0.95;
  if (/\b(animated|moving|orbiting|spinning|pulsing)\s+(words?|letters?|typography|text)\b/.test(lower)) return 0.85;
  if (/\b(typography|text)\b.*\b(animated|moving|kinetic|orbiting|spinning|pulsing)\b/.test(lower)) return 0.85;
  return 0;
};
const strudelConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/\bstrudel\b|\btidal\b|live\s*coding\s*music/.test(lower)) return 0.95;
  if (/\b(techno|drum|beat|rhythm|sequencer|pattern)\b.*\bmusic\b/.test(lower)) return 0.85;
  if (/\bcycle\b|\bnote\b|\bchord\b|\bmelody\b.*\bsequence/.test(lower)) return 0.75;
  if (/\b(beat|drum|bass)\b|synth.*sequence/.test(lower)) return 0.65;
  return 0;
};
const hydraConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/\bglsl\b|\bfragment\s+shader\b|\bshader\b/.test(lower)) return 0;
  if (/hydra|video\s*synth|visual\s*synthesis/.test(lower)) return 0.95;
  if (/kaleid|oscillator|modulate.*video/.test(lower)) return 0.7;
  return 0;
};
const toneConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/\btone\.?js\b|\btonejs\b|web\s*audio\s*api/.test(lower)) return 0.95;
  if (/\bsynth\b|\bsynthesizer\b.*\bjs\b/.test(lower)) return 0.90;
  if (/\bbass\b|\bdrone\b|\barp\b|\bsequencer\b|\bdelay\b|\breverb\b/.test(lower)) return 0.80;
  if (/\bsynth\b|\bsynthesizer\b/.test(lower)) return 0.70;
  return 0;
};
const p5Confidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/\bp5(?:\.js)?\b|\bp5js\b|\bprocessing\b/.test(lower)) return 0.95;
  if (/\b(createcanvas|setup\(\)|draw\(\)|mousepressed|keypressed)\b/.test(lower)) return 0.9;
  if (/\b(sketch|canvas)\b.*\b(generative|interactive|animated|art)\b/.test(lower)) return 0.75;
  if (/\bgenerative\s+sketch\b|\binteractive\s+sketch\b/.test(lower)) return 0.75;
  return 0;
};
const nbeConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/\b(do not|don't|dont|never|avoid)\s+(?:use\s+)?nbe\b/.test(lower)) return 0;
  if (/\bnbe\b|\bneural\s*bloom\b/.test(lower)) return 0.95;
  if (/\b(cascade\s+neural\s+field|neural[-\s]field\s+(?:fluid|render|sim|simulation|art))\b/.test(lower)) return 0.9;
  if (/\bflowing\s+fluid\s+art\b/.test(lower)) return 0.7;
  return 0;
};
const shaderEntry: GeneratorEntry = {
  name: 'shader',
  canHandle: shaderConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { ShaderGenerator } = await import('./glsl/ShaderGenerator.js');
    const gen = new ShaderGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const threeEntry: GeneratorEntry = {
  name: 'three',
  canHandle: threeConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { ThreeGenerator } = await import('./three/ThreeGenerator.js');
    const gen = new ThreeGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
export const datamoshConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/target creative domain:\s*datamosh\b/i.test(lower)) return 0.99;
  if (/\bdatamosh(?:ing|ed)?\b|\bi[-\s]?frame\s+strip|\bp[-\s]?frame\s+(?:bloom|smear|repeat|hold)\b|\bcodec\s+glitch\b/i.test(lower)) return 0.95;
  return 0;
};
const datamoshEntry: GeneratorEntry = {
  name: 'datamosh',
  canHandle: datamoshConfidence,
  generate: async (prompt: string) => {
    const { DatamoshGenerator } = await import('./next/DatamoshGenerator.js');
    const { LLMClient } = await import('../llm/LLMClient.js');
    return { code: await new DatamoshGenerator(new LLMClient({ role: 'generator' })).generate(prompt) };
  },
};
export const cinemaConfidence = (prompt: string): number => {
  const lower = prompt.toLowerCase();
  if (/target creative domain:\s*(?:cinema|code[-\s]?video|code[-\s]?cinema)\b/i.test(lower)) return 0.99;
  if (/\bdatamosh(?:ing|ed)?\b|\bblender\b|\bbpy\b|\bstrudel\b|\btone\.?js\b/i.test(lower)) return 0;
  if (/\bcode[\s-]+cinema\b|\bcode[\s-]+only\s+video\b|\bvideo\s+made\s+(?:entirely\s+)?(?:of|with)\s+code\b|\btitle\s+sequence\b|\bsaul\s+bass\b|\bscanimate\b|\bdemoscene\b|\b16mm\s+film\b|\bsilent\s+film\b/i.test(lower)) return 0.96;
  if (/\bmotion\s+graphics\s+video\b|\bretro\s+video\b|\bcrt\s+video\b|\bvhs\s+video\b|\boscilloscope\s+(?:video|film|intro)\b/i.test(lower)) return 0.92;
  return 0;
};
const cinemaEntry: GeneratorEntry = {
  name: 'cinema',
  canHandle: cinemaConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { CinemaGenerator } = await import('./cinema/CinemaGenerator.js');
    const gen = new CinemaGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const htmlEntry: GeneratorEntry = {
  name: 'html',
  canHandle: htmlConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { HTMLWebGenerator } = await import('./html/HTMLWebGenerator.js');
    const gen = new HTMLWebGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, { responsive: true, includeAnimations: true, darkMode: true, ...params, }));
  },
};
const datavizEntry: GeneratorEntry = {
  name: 'dataviz',
  canHandle: datavizConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { DataVizGenerator } = await import('./dataviz/DataVizGenerator.js');
    const gen = new DataVizGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const customEntry: GeneratorEntry = {
  name: 'custom',
  canHandle: customConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { CustomGenerator } = await import('./custom/CustomGenerator.js');
    const gen = new CustomGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const blenderEntry: GeneratorEntry = {
  name: 'blender',
  canHandle: blenderConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { BlenderGenerator } = await import('./blender/BlenderGenerator.js');
    const gen = new BlenderGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const svgEntry: GeneratorEntry = {
  name: 'svg',
  canHandle: svgConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { SVGGenerator } = await import('./svg/SVGGenerator.js');
    const gen = new SVGGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const asciiEntry: GeneratorEntry = {
  name: 'ascii',
  canHandle: asciiConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { ASCIIArtGenerator } = await import('./ascii/ASCIIArtGenerator.js');
    const gen = new ASCIIArtGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, { style: 'abstract', width: 60, height: 12, ...params, }));
  },
};
const strudelEntry: GeneratorEntry = {
  name: 'strudel',
  canHandle: strudelConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { StrudelGenerator } = await import('./strudel/StrudelGenerator.js');
    const gen = new StrudelGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const hydraEntry: GeneratorEntry = {
  name: 'hydra',
  canHandle: hydraConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { HydraGenerator } = await import('./hydra/HydraGenerator.js');
    const gen = new HydraGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const toneEntry: GeneratorEntry = {
  name: 'tone',
  canHandle: toneConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { ToneGenerator } = await import('./tone/ToneGenerator.js');
    const gen = new ToneGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const textgenEntry: GeneratorEntry = {
  name: 'textgen',
  canHandle: textgenConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { TextGenerativeGenerator } = await import('./textgen/TextGenerativeGenerator.js');
    const gen = new TextGenerativeGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, { form: 'freeform', style: 'minimal', maxLines: 30, maxWidth: 60, unicode: true, ...params, }));
  },
};
const kineticEntry: GeneratorEntry = {
  name: 'kinetic',
  canHandle: kineticConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { KineticGenerator } = await import('./kinetic/KineticGenerator.js');
    const gen = new KineticGenerator();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const p5Entry: GeneratorEntry = {
  name: 'p5',
  canHandle: p5Confidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { P5GeneratorV2 } = await import('./p5/P5GeneratorV2.js');
    const gen = new P5GeneratorV2();
    return generateWithFitnessMetadata(gen, () => gen.generate(prompt, params));
  },
};
const nbeEntry: GeneratorEntry = {
  name: 'nbe',
  canHandle: nbeConfidence,
  generate: async (prompt: string, params?: Record<string, unknown>) => {
    const { NbeGenerator } = await import('./nbe/NbeGenerator.js');
    if (params && Object.keys(params).length > 0) { return new NbeGenerator().generate(prompt, params as never); }
    try {
      const { LLMClient } = await import('../llm/LLMClient.js');
      const { describeSettingsSpec, parseEngineReply } = await import('./engine/EngineSettings.js');
      const { NBE_SETTINGS_SPEC, renderNbeFromChoice, validateNbeSettings } = await import('./nbe/NbeSettings.js');
      const llm = new LLMClient({ role: 'generator' });
      const res = await llm.complete({
        systemPrompt: 'You design fluid light field physics and mineral OKLab palettes for S1NTR nbe. Return ONLY one JSON object.',
        prompt: [
          describeSettingsSpec('nbe', NBE_SETTINGS_SPEC),
          '- fieldLaw: optional pure math JS expression "[dvx, dvy]" over (nx, ny, t, r, theta, dens, Math.*) for custom currents or vortices (<=240 chars).',
          '',
          `Brief: ${prompt}`,
        ].join('\n'),
        maxTokens: 900,
        temperature: 0.45,
      });
      if (res.success && res.text) {
        const choice = validateNbeSettings(parseEngineReply('nbe', res.text));
        return {
          code: renderNbeFromChoice(prompt, choice),
          model: choice.settings.fieldLaw ? 'nbe-neural-field+llm-law' : 'nbe-neural-field+llm-settings',
          thinking: `LLM-authored nbe settings (${choice.settings.layout}, ${choice.settings.emitters} emitters${choice.settings.fieldLaw ? `, fieldLaw=${choice.settings.fieldLaw}` : ''}): ${choice.reason}`,
        };
      }
    } catch {
      // Programmatic/offline callers without a configured provider fall back to deterministic defaults.
    }
    return new NbeGenerator().generate(prompt, params as never);
  },
};
let pluginSummary: PluginLoadSummary = { loaded: 0, total: 0, failed: 0 };
const staticGeneratorEntries: GeneratorEntry[] = [ shaderEntry, threeEntry, datavizEntry, customEntry, blenderEntry, svgEntry, htmlEntry, asciiEntry, kineticEntry, textgenEntry, strudelEntry, hydraEntry, toneEntry, p5Entry, nbeEntry, datamoshEntry, cinemaEntry, ];
interface PluginLoadSummary { loaded: number; total: number; failed: number; }
async function loadPlugins(): Promise<PluginLoadSummary> {
  try {
    const results = await pluginLoader.loadAll();
    for (const plugin of pluginLoader.getAllPlugins()) {
      generatorRegistry.register({ name: plugin.manifest.id, canHandle: plugin.canHandle || (() => 0.1), generate: plugin.generate.bind(plugin), });
    }
    const loaded = results.filter((r) => r.success).length;
    return { loaded, total: results.length, failed: results.length - loaded };
  } catch (error) {
    Logger.warn('registerGenerators', 'Failed to load plugins:', error);
    return { loaded: 0, total: 0, failed: 0 };
  }
}
function registerMissingStaticGenerators(): number {
  const registeredNames = new Set(generatorRegistry.getAll().map((entry) => entry.name));
  let registered = 0;
  for (const entry of staticGeneratorEntries) {
    if (registeredNames.has(entry.name)) continue;
    generatorRegistry.register(entry);
    registeredNames.add(entry.name);
    registered += 1;
  }
  return registered;
}
let initInFlight: Promise<void> | null = null;
export async function registerAllGenerators(): Promise<void> {
  if (generatorRegistry.getAll().length > 0) { return; }
  if (initInFlight) { return initInFlight; }
  const pending = (async () => {
    pluginSummary = await loadPlugins();
    const missingStaticCount = registerMissingStaticGenerators();
    if (pluginSummary.total === 0) {
      Logger.info('registerGenerators', `Registered ${missingStaticCount} static generators`);
    } else {
      const { loaded, total, failed } = pluginSummary;
      const failureNote = failed > 0 ? ` (${failed} missing compiled entry)` : '';
      Logger.info(
        'registerGenerators',
        `plugins: ${loaded}/${total} loaded${failureNote}; registered ${missingStaticCount} static generators`,
      );
    }
  })();
  initInFlight = pending;
  try {
    await pending;
  } finally {
    if (initInFlight === pending) { initInFlight = null; }
  }
}
export {
  shaderConfidence,
  threeConfidence,
  svgConfidence,
  htmlConfidence,
  datavizConfidence,
  customConfidence,
  blenderConfidence,
  asciiConfidence,
  textgenConfidence,
  strudelConfidence,
  hydraConfidence,
  toneConfidence,
  kineticConfidence,
  p5Confidence,
  nbeConfidence,
};
