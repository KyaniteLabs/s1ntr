import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AestheticCritic } from '../../../src/aesthetic/AestheticCritic.js';
import { deriveParametricCreativeVector, synthesizeBriefVocabularyGuidance } from '../../../src/creative-vocabulary/ParametricDesignSpace.js';
import { parametricDesignSection } from '../../../src/runtime-core/BriefCraftSection.js';
import { SymbolicCreativeLanguage } from '../../../src/brain/SymbolicCreativeLanguage.js';
import { compileCreativeThesis } from '../../../src/creative-intelligence/CreativeIntelligence.js';
import { createDeterministicMusicArtifact, createParametricMusicArtifact, measureAudio } from '../../../src/music/MusicSoundArtifact.js';
import { generateMusicToVisual } from '../../../src/musicToVisual/generateMusicToVisual.js';
import { generateVisuals } from '../../../src/generateVisuals.js';
import { extractBehavior, detectDomain } from '../../../src/evolution/BehaviorVectors.js';
import { CreativeWorldModel } from '../../../src/intuition/CreativeWorldModel.js';
import { HeuristicScorer } from '../../../src/swarm/HeuristicScorer.js';
import { CreativeEvaluator } from '../../../src/core/CreativeEvaluator.js';
import { loadLearnedTasteGuidance, recordAcceptedPiece } from '../../../src/learning/PieceExemplars.js';
import { synthesizeParametricExemplar } from '../../../src/llm/ParametricExemplarSynthesizer.js';
import { PromptBuilder } from '../../../src/llm/PromptBuilder.js';
import { deriveParametricNbeSettings, glazeChemistryToNbeField, nbeEmitterPoints, NBE_EMITTER_LAYOUTS, validateNbeSettings } from '../../../src/generators/nbe/NbeSettings.js';
import { NbeGenerator, validateNbeFieldLaw } from '../../../src/generators/nbe/NbeGenerator.js';
import { GLSLValidator } from '../../../src/core/validators/GLSLValidator.js';
import { ShaderGenerator } from '../../../src/generators/glsl/ShaderGenerator.js';
import { deriveParametricMusicPlan, EXTENDED_CHORD_INTERVALS, EXTENDED_PROGRESSIONS } from '../../../src/music/TheoryEngine.js';
import { synthesizeParametricSongStructure, listTemplates } from '../../../src/music/StructureTemplates.js';
import { PromptLibrary } from '../../../src/prompts/PromptLibrary.js';
import '../../../src/prompts/music.js';

const tmpDirs: string[] = [];
function makeTmp(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeRgbaFrame(width: number, height: number, fill: (x: number, y: number) => [number, number, number]): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y);
      const i = (y * width + x) * 4;
      rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
    }
  }
  return rgba;
}

describe('Track 2 v3 parametric architecture across all domains', () => {
  it('Category 4: AestheticCritic evaluates perceptual OKLCH frames, layout saliency, multi-domain typography, and STFT audio', () => {
    const critic = new AestheticCritic();
    // Muddy low-contrast frame triggers perceptual-mud and low-perceptual-contrast
    const muddyFrame = makeRgbaFrame(64, 64, () => [110, 108, 92]);
    const muddyReport = critic.critiqueWithMedia('', { frames: [{ width: 64, height: 64, rgba: muddyFrame }] });
    expect(muddyReport.violations.some(v => v.rule === 'perceptual-mud')).toBe(true);
    expect(muddyReport.violations.some(v => v.rule === 'low-perceptual-contrast')).toBe(true);

    // Crisp high-contrast composed frame scores substantially higher than muddy flat frame
    const crispFrame = makeRgbaFrame(64, 64, (x, y) => {
      const d = Math.hypot(x - 32, y - 32);
      if (d < 14) return [242, 168, 56];
      if (d < 22) return [32, 148, 212];
      return [18, 26, 40];
    });
    const crispReport = critic.critiqueWithMedia('<svg viewBox="0 0 64 64"><g><text font-size="24">A</text><text font-size="12">B</text></g></svg>', {
      frames: [{ width: 64, height: 64, rgba: crispFrame }],
    });
    expect(crispReport.score).toBeGreaterThan(muddyReport.score + 0.3);

    // Clipped DC-offset audio flags audio-clipping and dc-offset
    const badSamples = new Float32Array(2048).fill(1.0);
    const badAudio = critic.critiqueWithMedia('', { audio: { samples: badSamples, sampleRate: 8000 } }, { enabledCritics: ['sound'] });
    expect(badAudio.violations.some(v => v.rule === 'audio-clipping')).toBe(true);
    expect(badAudio.violations.some(v => v.rule === 'dc-offset')).toBe(true);

    // Clean harmonic audio scores higher than clipped DC signal
    const cleanSamples = new Float32Array(2048);
    for (let i = 0; i < cleanSamples.length; i++) {
      cleanSamples[i] = 0.35 * Math.sin((2 * Math.PI * 440 * i) / 8000) + 0.25 * Math.sin((2 * Math.PI * 660 * i) / 8000);
    }
    const cleanAudio = critic.critiqueWithMedia('', { audio: { samples: cleanSamples, sampleRate: 8000 } }, { enabledCritics: ['sound'] });
    expect(cleanAudio.score).toBeGreaterThan(badAudio.score + 0.3);
  });

  it('Category 5: ParametricDesignSpace produces deterministic brief-coupled vectors and SymbolicCreativeLanguage mines structural operators', () => {
    const v1 = deriveParametricCreativeVector('calm ocean glass horizon 74 bpm', 'p5');
    const v2 = deriveParametricCreativeVector('calm ocean glass horizon 74 bpm', 'p5');
    const v3 = deriveParametricCreativeVector('volcanic vortex magma drums 148 bpm', 'shader');
    expect(v1).toEqual(v2);
    expect(v1.tempoBpm).toBe(74);
    expect(v3.tempoBpm).toBe(148);
    expect(v1.spatialTopology).toBe('stratified-horizon');
    expect(v3.spatialTopology).toBe('radial-vortex');
    expect(synthesizeBriefVocabularyGuidance('ocean glass 74 bpm', 'p5')).toContain('PARAMETRIC DESIGN VECTOR');
    expect(parametricDesignSection('ocean glass', 'p5', { SINTER_BRIEF_CRAFT: 'off' })).toBe('');

    const lang = new SymbolicCreativeLanguage();
    const found = lang.discoverSymbols(
      'float d = smin(a, b, 0.2); float q = fbm(p + fbm(p)); renderer.toneMapping = THREE.ACESFilmicToneMapping; stage.act("a", 0, 3, {}, () => {});',
      'shader',
    );
    const names = found.map(s => s.name);
    expect(names).toContain('sdf-smooth-union');
    expect(names).toContain('domain-warped-fbm');
    expect(names).toContain('aces-filmic-tonemap');
    expect(names).toContain('multi-act-cinema-stage');
  });

  it('Category 6: MusicSoundArtifact runs full-buffer STFT, generateMusicToVisual decodes real WAV 16-band FFT, and generateVisuals avoids Math.random()', async () => {
    const thesis = compileCreativeThesis('Music with a strong rhythmic pulse.');
    const det = createDeterministicMusicArtifact(thesis);
    const paramA = createParametricMusicArtifact(thesis, 'bright crystal bells 138 bpm lydian');
    const paramB = createParametricMusicArtifact(thesis, 'dark ambient drone 68 bpm phrygian');
    expect(det.evidence.provenance.capture.schedule).toContain('256-sample centroid DFT');
    expect(paramA.evidence.target.bpm).toBe(138);
    expect(paramB.evidence.target.bpm).toBe(68);
    expect(paramA.evidence.artifactDigest).not.toBe(paramB.evidence.artifactDigest);

    // Late-buffer high-frequency burst shifts full-buffer STFT centroid upward
    const low = new Float32Array(8000);
    const lateHigh = new Float32Array(8000);
    for (let i = 0; i < 8000; i++) {
      low[i] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / 8000);
      lateHigh[i] = i < 4000 ? low[i]! : 0.4 * Math.sin((2 * Math.PI * 2400 * i) / 8000);
    }
    expect(measureAudio(lateHigh).spectralCentroidHz).toBeGreaterThan(measureAudio(low).spectralCentroidHz + 400);

    const m2v = await generateMusicToVisual('Music with a coherent chord harmony.', { allowTemplateFallback: true });
    expect(m2v.audioInput?.fft.length).toBe(16);
    expect(typeof m2v.audioInput?.features?.zcr).toBe('number');
    expect((m2v.audioInput?.features?.zcr ?? 0)).toBeGreaterThan(0);

    const vis = await generateVisuals({ prompt: 'particle storm', platform: 'p5', allowTemplateFallback: true });
    expect(vis.code).not.toContain('Math.random()');
    const src = readFileSync(path.join(process.cwd(), 'src/generateVisuals.ts'), 'utf8');
    expect(src).not.toMatch(/Math\.random\s*\(/);
  });

  it('Category 7: multi-domain BehaviorVectors, CreativeWorldModel, deterministic HeuristicScorer, CreativeEvaluator, and holdout-safe PieceExemplars', async () => {
    expect(extractBehavior('const stage = SinterCinema.create({}); stage.act("a",0,2,{},()=>{});', 'cinema').length).toBe(64);
    expect(detectDomain('import bpy\nbpy.ops.mesh.primitive_cube_add()')).toBe('three');
    expect(detectDomain('var CONVERGENCE_STEPS = 480;')).toBe('glsl');

    const pyBeh = CreativeWorldModel.extractBehavior('# comment\nimport bpy\ndef build():\n  for i in range(4):\n    pass', 'blender');
    expect(pyBeh.hasFunctions).toBe(1);
    expect(pyBeh.hasLoops).toBe(1);
    expect(pyBeh.commentDensity).toBeCloseTo(0.2, 1);

    const outputs = new Map([
      ['p1', { personaId: 'p1', content: 'function draw() { return 1; }', tokenCount: 10, latencyMs: 1 }],
      ['p2', { personaId: 'p2', content: 'function draw() { return 2; }', tokenCount: 10, latencyMs: 1 }],
    ]);
    const personas = [
      { id: 'p1', name: 'A', role: 'r', systemPrompt: '', votingPower: 1, maxTokens: 100 },
      { id: 'p2', name: 'B', role: 'r', systemPrompt: '', votingPower: 1, maxTokens: 100 },
    ];
    const w1 = HeuristicScorer.score(outputs as never, personas as never, 'draw', []).winnerId;
    const w2 = HeuristicScorer.score(outputs as never, personas as never, 'draw', []).winnerId;
    expect(w1).toBe(w2);

    const cinemaRes = CreativeEvaluator.assess(`const s = SinterCinema.create({ style: 'custom', optics: {} });
stage.act('a',0,3,{},(_,s)=>{s.layers.bg; s.draw.contourLines();});
stage.act('b',3,6,{},(_,s)=>{s.cam.begin(); s.draw.wireframeSolid();});
stage.act('c',6,9,{},(_,s)=>{s.draw.kineticType();});
stage.score({ bpm: 120 });`);
    expect(cinemaRes.score).toBeGreaterThanOrEqual(0.75);
    expect(CreativeEvaluator.assess('import bpy\nbpy.ops.mesh.primitive_cube_add()\nbpy.ops.object.light_add()\nbpy.ops.object.camera_add()\nmat = bpy.data.materials.new("M")\nbsdf = mat.node_tree.nodes.get("Principled BSDF")\nbpy.context.active_object.modifiers.new("B", "BEVEL")\n# real geometry').score).toBeGreaterThanOrEqual(0.7);
    expect(CreativeEvaluator.assess('import bpy\nbpy.ops.mesh.primitive_cube_add()\n# camera light Principled BSDF bevel').score).toBeLessThan(0.55);
    expect(CreativeEvaluator.assess('var CASCADE = []; var PALETTE = {}; function rgbToOklab(){} function oklabToRgb(){} var CONVERGENCE_STEPS = 480; var vorticity = 0.2; const tag = "nbe:converged sinter-engine-choice";').score).toBeGreaterThanOrEqual(0.75);

    const root = makeTmp('w3-taste-');
    const learnDir = path.join(root, '.sinter', 'learning');
    mkdirSync(learnDir, { recursive: true });
    await recordAcceptedPiece(root, {
      name: 'shader-good', domain: 'shader', score: 0.92, prompt: 'a', promptId: 'good-p',
      source: 'float q = fbm(p + fbm(p)); float d = smin(a, b, 0.2);', at: '2026-12-01T00:00:00Z',
    });
    await recordAcceptedPiece(root, {
      name: 'shader-bad', domain: 'shader', score: 0.4, prompt: 'b', promptId: 'bad-p',
      source: 'void main() { gl_FragColor = vec4(1.0); } // oklch(0.5 0.1 20)', at: '2026-12-02T00:00:00Z',
    });
    writeFileSync(path.join(learnDir, 'holdout-prompts.txt'), 'good-p\n');
    const guidance = await loadLearnedTasteGuidance('shader', root);
    expect(guidance).not.toContain('domain-warp-fbm');
  });

  it('Category 8: parametric exemplars, NBE continuous glaze & layouts, GLSL chunk expansion, music plan, and valid Strudel prompt', () => {
    const cinemaEx = synthesizeParametricExemplar('cinema', 'cobalt glass refraction 118 bpm');
    expect(cinemaEx).toContain("style: 'custom'");
    expect(cinemaEx).not.toContain('saul-bass-1959');
    expect(synthesizeParametricExemplar('kinetic', 'glacial prism')).not.toContain('DUSK');
    expect(synthesizeParametricExemplar('dataviz', 'seismic drift')).not.toContain('Aurora');
    expect(synthesizeParametricExemplar('unknown', 'test')).toBe('// Code here');

    const pb = new PromptBuilder({ model: 'qwen2.5-coder:7b', provider: 'ollama', baseUrl: 'http://localhost:11434' } as never);
    const built = pb.build({ domain: 'p5', userRequest: 'warm terracotta ridges' });
    expect(built.user).toContain('OKLCH palette');

    expect(NBE_EMITTER_LAYOUTS).toContain('lissajous');
    expect(NBE_EMITTER_LAYOUTS).toContain('phyllotaxis');
    expect(NBE_EMITTER_LAYOUTS).toContain('dipole');
    expect(NBE_EMITTER_LAYOUTS).toContain('lattice');
    expect(NBE_EMITTER_LAYOUTS).not.toContain('spiral');
    expect(nbeEmitterPoints({ layout: 'phyllotaxis', emitters: 6, seed: 42 }).length).toBe(6);
    expect(() => validateNbeSettings({ layout: 'spiral' })).toThrow();
    const g1 = glazeChemistryToNbeField({ sio2Al2o3: 7.0, cte: 6.5, knaoCao: 0.2, ironUmf: 0.05 });
    const g2 = glazeChemistryToNbeField({ sio2Al2o3: 9.0, cte: 6.5, knaoCao: 0.6, ironUmf: 0.35 });
    expect(g1.regime).toBe('beer-lambert-strata');
    expect(g2.regime).toBe('beer-lambert-strata');
    expect(g1.persistence).not.toBe(g2.persistence);
    expect(g1.fieldLaw).not.toBe(g2.fieldLaw);
    expect(NBE_EMITTER_LAYOUTS).toContain(deriveParametricNbeSettings('glacier lattice').layout);
    const longLaw = `[Math.sin(nx*2+${'0+'.repeat(110)}ny), Math.cos(ny*2)]`;
    expect(longLaw.length).toBeGreaterThan(240);
    expect(validateNbeFieldLaw(longLaw).valid).toBe(true);
    expect(new NbeGenerator().generate('test', { fieldLaw: longLaw }).code).toContain('rimLight');

    const chunkShader = 'precision mediump float;\nuniform float u_time;\n#include <sinter/noise>\nvoid main(){ float n = sn_fbm(vec2(u_time)); gl_FragColor = vec4(vec3(n), 1.0); }';
    expect(GLSLValidator.validate(chunkShader).valid).toBe(true);
    const recovery = (new ShaderGenerator({ model: 'x', provider: 'ollama', baseUrl: 'http://127.0.0.1:1' } as never) as unknown as { providerRecoveryShader: (p: string) => string }).providerRecoveryShader('crimson magma vortex');
    expect(GLSLValidator.validate(recovery).valid).toBe(true);

    expect(Object.keys(EXTENDED_CHORD_INTERVALS).length).toBeGreaterThan(7);
    expect(Object.keys(EXTENDED_PROGRESSIONS).length).toBeGreaterThan(5);
    expect(deriveParametricMusicPlan('phrygian desert tension 134 bpm').bpm).toBe(134);
    expect(listTemplates()).toEqual(['pop', 'rap', 'ballad', 'punk', 'singer-songwriter']);
    expect(synthesizeParametricSongStructure('cinematic film build', 'Test').sections.length).toBeGreaterThanOrEqual(5);

    const strudelPrompt = PromptLibrary.get('music.strudel');
    expect(strudelPrompt?.systemPrompt).not.toContain('$: s("bd*4"),');
    expect(strudelPrompt?.systemPrompt).toContain('setcpm(');
  });
});
