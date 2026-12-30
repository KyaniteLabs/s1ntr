import { describe, it, expect, vi, afterEach } from 'vitest';
import { CinemaGenerator, buildCinemaPromptCard } from '../../../src/generators/cinema/CinemaGenerator.js';
import {
  CINEMA_STYLE_CATALOG,
  deriveCinemaDirection,
  getCinemaStyle,
  matchCinemaStyles,
} from '../../../src/generators/cinema/CinemaStyleCatalog.js';
import {
  NBE_EMITTER_LAYOUTS,
  deriveParametricNbeSettings,
  glazeChemistryToNbeField,
  nbeCascadeFromSettings,
  nbeEmitterPoints,
  nbeParamsFromSettings,
  readEngineChoice,
  renderNbeFromChoice,
  validateNbeSettings,
} from '../../../src/generators/nbe/NbeSettings.js';
import { LLMClient, type LLMCompleteResult } from '../../../src/llm/LLMClient.js';
import { synthesizeParametricExemplar } from '../../../src/llm/ParametricExemplarSynthesizer.js';
import { CinemaValidator } from '../../../src/core/validators/CinemaValidator.js';
import { analyzeCodeIntricacy } from '../../../src/core/IntricacyAnalysis.js';
import { GenerationError } from '../../../src/errors/GenerationError.js';

const HIGH_INTRICACY_CINEMA = synthesizeParametricExemplar('cinema', 'daylight architectural relief travertine');

const LOW_INTRICACY_CINEMA = `const stage = SinterCinema.create({ width: 640, height: 360, fps: 24, duration: 6, style: 'custom' });
stage.act('a1', 0, 2, {}, (s) => { s.layers.bg.fillStyle = '#111'; s.layers.bg.fillRect(0, 0, 640, 360); });
stage.act('a2', 2, 4, {}, (s) => { s.layers.mid.fillStyle = '#eee'; s.layers.mid.fillRect(10, 10, 20, 20); });
stage.act('a3', 4, 6, {}, (s) => { s.layers.fg.fillStyle = '#999'; s.layers.fg.fillRect(30, 30, 20, 20); s.layers.hud.fillStyle = '#fff'; });
stage.score({ bpm: 90, rootMidi: 48, scale: [0, 2, 4, 7, 9], voices: [{ type: 'warm-pad', gain: 0.2 }] });`;

const INVALID_CINEMA = `const stage = SinterCinema.create({ width: 640, height: 360, fps: 24, duration: 6 });
stage.act('a1', 0, 6, {}, (s) => { const x = Math.random(); s.layers.bg.fillRect(x, 0, 10, 10); });`;

function makeResult(overrides: Partial<LLMCompleteResult>): LLMCompleteResult {
  return {
    text: '',
    success: true,
    error: undefined,
    provider: 'openai',
    model: 'glm-4.5-air',
    endpoint: 'http://127.0.0.1:9/v1/chat/completions',
    endpointStyle: 'openai',
    fallbackUsed: false,
    ...overrides,
  };
}

function makeCinemaFixture() {
  const llm = new LLMClient({
    provider: 'openai',
    model: 'glm-4.5-air',
    baseUrl: 'http://127.0.0.1:9/v1',
    apiKey: 'test-key',
    role: 'generator',
  });
  const spy = vi.spyOn(llm, 'complete');
  const gen = new CinemaGenerator(llm);
  return { llm, spy, gen };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CinemaGenerator', () => {
  it('fixtures satisfy CinemaValidator and intricacy split as expected', () => {
    expect(CinemaValidator.validate(HIGH_INTRICACY_CINEMA).valid).toBe(true);
    expect(analyzeCodeIntricacy(HIGH_INTRICACY_CINEMA, 'cinema').passed).toBe(true);
    expect(CinemaValidator.validate(LOW_INTRICACY_CINEMA).valid).toBe(true);
    expect(analyzeCodeIntricacy(LOW_INTRICACY_CINEMA, 'cinema').passed).toBe(false);
    expect(CinemaValidator.validate(INVALID_CINEMA).valid).toBe(false);
  });

  it('returns fenced executable JS on the first call when draft passes validation and intricacy', async () => {
    const { spy, gen } = makeCinemaFixture();
    spy.mockResolvedValueOnce(makeResult({ text: `\`\`\`javascript\n${HIGH_INTRICACY_CINEMA}\n\`\`\`` }));

    const output = await gen.generate('daylight architectural relief travertine', { duration: 6, fps: 24 });
    expect(output).toBe(HIGH_INTRICACY_CINEMA.trim());
    expect(spy.mock.calls.length).toBe(1);
    expect(spy.mock.calls[0]?.[0].prompt).toContain('// BLUEPRINT');
  });

  it('elevates a valid low-intricacy draft and keeps the higher-scoring script', async () => {
    const { spy, gen } = makeCinemaFixture();
    spy
      .mockResolvedValueOnce(makeResult({ text: LOW_INTRICACY_CINEMA }))
      .mockResolvedValueOnce(makeResult({ text: HIGH_INTRICACY_CINEMA }));

    const elevated = await gen.generate('custom geometric study');
    expect(elevated).toBe(HIGH_INTRICACY_CINEMA.trim());
    expect(spy.mock.calls.length).toBe(2);
    expect(spy.mock.calls[1]?.[0].prompt).toContain('Elevate this valid');
  });

  it('retains the valid initial draft when elevation returns invalid code or empty text', async () => {
    const { spy, gen } = makeCinemaFixture();
    spy
      .mockResolvedValueOnce(makeResult({ text: LOW_INTRICACY_CINEMA }))
      .mockResolvedValueOnce(makeResult({ text: INVALID_CINEMA }));

    const outputInvalid = await gen.generate('custom minimal plate');
    expect(outputInvalid).toBe(LOW_INTRICACY_CINEMA.trim());

    spy
      .mockResolvedValueOnce(makeResult({ text: LOW_INTRICACY_CINEMA }))
      .mockResolvedValueOnce(makeResult({ text: '', success: false, error: 'rate limit' }));

    const outputEmpty = await gen.generate('custom minimal plate');
    expect(outputEmpty).toBe(LOW_INTRICACY_CINEMA.trim());
  });

  it('repairs an invalid draft and an empty response in one bounded repair pass', async () => {
    const { spy, gen } = makeCinemaFixture();
    spy
      .mockResolvedValueOnce(makeResult({ text: INVALID_CINEMA }))
      .mockResolvedValueOnce(makeResult({ text: HIGH_INTRICACY_CINEMA }));

    const repairedFromInvalid = await gen.generate('limestone courtyard');
    expect(repairedFromInvalid).toBe(HIGH_INTRICACY_CINEMA.trim());
    expect(spy.mock.calls[1]?.[0].prompt).toContain('PREVIOUS SCRIPT:');

    spy
      .mockResolvedValueOnce(makeResult({ text: '' }))
      .mockResolvedValueOnce(makeResult({ text: LOW_INTRICACY_CINEMA }));

    const repairedFromEmpty = await gen.generate('limestone courtyard');
    expect(repairedFromEmpty).toBe(LOW_INTRICACY_CINEMA.trim());
    expect(spy.mock.calls[3]?.[0].prompt).toContain('LLM returned empty response');
  });

  it('throws GenerationError when transport fails and repair also fails validation', async () => {
    const { spy, gen } = makeCinemaFixture();
    spy
      .mockResolvedValueOnce(makeResult({ text: '', success: false, error: 'upstream timeout' }))
      .mockResolvedValueOnce(makeResult({ text: INVALID_CINEMA }));

    await expect(gen.generate('broken run')).rejects.toBeInstanceOf(GenerationError);

    spy
      .mockResolvedValueOnce(makeResult({ text: INVALID_CINEMA }))
      .mockResolvedValueOnce(makeResult({ text: '', success: false, error: 'repair down' }));

    await expect(gen.generate('broken repair')).rejects.toThrow('repair down');
  });

  it('exposes validateOutput and buildCinemaPromptCard accurately', () => {
    const { gen } = makeCinemaFixture();
    const check = gen as unknown as { validateOutput: (code: string) => { valid: boolean; error?: string } };
    expect(check.validateOutput(HIGH_INTRICACY_CINEMA)).toEqual({ valid: true, error: undefined });
    const bad = check.validateOutput(INVALID_CINEMA);
    expect(bad.valid).toBe(false);
    expect(bad.error).toContain('Math.random');
    expect(buildCinemaPromptCard('1984 crt synthwave')).toContain('SinterCinema.create');
  });
});

describe('CinemaStyleCatalog', () => {
  it('looks up styles by id and falls back to swiss-kinetic on empty prompt', () => {
    expect(getCinemaStyle('bauhaus-1926')?.era).toBe('1926');
    expect(getCinemaStyle('unknown-style')).toBeUndefined();
    expect(CINEMA_STYLE_CATALOG.length).toBe(12);
    expect(matchCinemaStyles('').primary.id).toBe('swiss-kinetic');
  });

  it('matches primary and secondary styles when multiple era keywords appear', () => {
    const matched = matchCinemaStyles('1984 crt synthwave with vhs tape tracking');
    expect(matched.primary.id).toBe('crt-1984');
    expect(matched.secondary?.id).toBe('vhs-broadcast');
  });

  it('derives era-matched optics and secondary blends', () => {
    const silent = deriveCinemaDirection('1924 silent film archival 16mm with bauhaus drafting grid');
    expect(silent.styleId).toBe('silent-16mm-1924');
    expect(silent.eraMatched).toBe(true);
    expect(silent.optics.monochrome).toBe(1);
    expect(silent.secondary?.id).toBe('bauhaus-1926');

    const demo = deriveCinemaDirection('geometric crest', { style: 'demoscene-1991' });
    expect(demo.styleId).toBe('demoscene-1991');
    expect(demo.eraMatched).toBe(true);
    expect(demo.optics.bayer).toBe(0.22);
    expect(demo.optics.bg).toBe(demo.palette[0]);
  });

  it('derives custom fast glass/prism FM and percussion cinema directions', () => {
    const dir = deriveCinemaDirection('fast crystal prism caustic glass digital pulse drum beat');
    expect(dir.styleId).toBe('custom');
    expect(dir.eraMatched).toBe(false);
    expect(dir.optics.bloom).toBe(0.28);
    expect(dir.optics.chroma).toBe(0.0024);
    expect(dir.optics.grain).toBe(0.018);
    expect(dir.score.scale).toEqual([0, 2, 4, 6, 7, 9, 11]);
    expect(dir.score.voices.map((v) => v.type)).toEqual(['warm-pad', 'sub', 'fm', 'kick', 'hat']);
  });

  it('derives custom calm noir acoustic paper/halftone/monochrome/trail directions', () => {
    const dir = deriveCinemaDirection(
      'calm noir shadow linen dot monochrome echo acoustic string',
    );
    expect(dir.eraMatched).toBe(false);
    expect(dir.optics.paper).toBe(0.12);
    expect(dir.optics.halftone).toBe(0.2);
    expect(dir.optics.monochrome).toBe(0.9);
    expect(dir.optics.persist).toBe(0.35);
    expect(dir.score.arcSwell).toBe(0.42);
    expect(dir.score.scale).toEqual([0, 2, 3, 5, 7, 8, 11]);
    expect(dir.score.voices.map((v) => v.type)).toEqual(['warm-pad', 'sub', 'pluck']);
  });

  it('derives custom warm dorian HUD and neutral bell/editorial recommended calls', () => {
    const hud = deriveCinemaDirection('warm drift telemetry instrument survey grid');
    expect(hud.eraMatched).toBe(false);
    expect(hud.optics.graticule).toBe(0.1);
    expect(hud.score.scale).toEqual([0, 2, 3, 5, 7, 9, 10]);
    expect(hud.recommendedCalls).toEqual([
      's.draw.contourLines',
      's.draw.fieldStreamlines',
      's.draw.reticle',
      's.draw.blueprintDimension',
      's.draw.layeredPlate',
      's.draw.swissTitle',
    ]);

    const neutral = deriveCinemaDirection('daylight limestone courtyard gallery', { style: 'custom' });
    expect(neutral.styleId).toBe('custom');
    expect(neutral.polarity).toBe('light');
    expect(neutral.score.voices.map((v) => v.type)).toEqual(['warm-pad', 'sub', 'pluck', 'bell']);
    expect(neutral.recommendedCalls).toEqual([
      's.draw.editorialGrid',
      's.draw.contourLines',
      's.draw.fieldStreamlines',
      's.draw.architecturalRelief',
      's.draw.vernierDial',
      's.draw.swissTitle',
    ]);
  });
});

describe('NbeSettings', () => {
  it('validates settings, preserves valid fieldLaw, and strips unsafe fieldLaw', () => {
    expect(() => validateNbeSettings(null)).toThrow('must be one JSON object');
    expect(() => validateNbeSettings({ reason: 'short' })).toThrow('reason must be one sentence');

    const defaults = validateNbeSettings({ reason: 'balanced glaze fluid study' });
    expect(defaults.settings.layout).toBe('dipole');
    expect(defaults.settings.emitters).toBe(3);
    expect(defaults.settings.fieldLaw).toBeUndefined();

    const validLaw = validateNbeSettings({
      reason: 'periodic wave current fits brief',
      fieldLaw: '[Math.sin(ny * 4), Math.cos(nx * 4)]',
    });
    expect(validLaw.settings.fieldLaw).toBe('[Math.sin(ny * 4), Math.cos(nx * 4)]');

    const unsafeLaw = validateNbeSettings({
      reason: 'strips disallowed network call',
      fieldLaw: 'window.fetch("http://example.invalid")',
    });
    expect(unsafeLaw.settings.fieldLaw).toBeUndefined();
  });

  it('computes finite emitter coordinates for all 9 layouts including single-point edges', () => {
    expect(NBE_EMITTER_LAYOUTS).toEqual([
      'center', 'scatter', 'ring', 'line', 'corners', 'lissajous', 'phyllotaxis', 'dipole', 'lattice',
    ]);
    expect(nbeEmitterPoints({ layout: 'center', emitters: 6, seed: 7 })).toEqual([[0.5, 0.5]]);
    expect(nbeEmitterPoints({ layout: 'corners', emitters: 2, seed: 7 })).toHaveLength(4);
    expect(nbeEmitterPoints({ layout: 'line', emitters: 1, seed: 7 })[0]?.[0]).toBeCloseTo(0.5, 5);
    expect(nbeEmitterPoints({ layout: 'lattice', emitters: 1, seed: 7 })).toEqual([[0.5, 0.5]]);

    for (const layout of ['scatter', 'ring', 'line', 'lissajous', 'phyllotaxis', 'dipole', 'lattice'] as const) {
      const pts = nbeEmitterPoints({ layout, emitters: 5, seed: 42 });
      expect(pts).toHaveLength(5);
      for (const [x, y] of pts) {
        expect(Number.isFinite(x) && x >= 0 && x <= 1).toBe(true);
        expect(Number.isFinite(y) && y >= 0 && y <= 1).toBe(true);
      }
    }
  });

  it('derives parametric settings, cascades, params, and round-trips escaped engine choice JSON', () => {
    const derived = deriveParametricNbeSettings('celadon ash glaze kiln');
    expect(derived.emitters >= 4 && derived.emitters <= 7).toBe(true);
    expect(derived.fieldLayers >= 4 && derived.fieldLayers <= 6).toBe(true);
    expect(derived.fieldLaw).toContain('Math.sin');

    const cascade = nbeCascadeFromSettings(derived);
    expect(cascade).toHaveLength(derived.fieldLayers);
    const params = nbeParamsFromSettings(derived);
    expect(params.fieldLaw).toBe(derived.fieldLaw);
    expect(params.convergenceSteps >= 240 && params.convergenceSteps <= 440).toBe(true);

    const choice = validateNbeSettings({ ...derived, reason: 'celadon ash glaze kiln brief' });
    const html = renderNbeFromChoice('celadon ash', { ...choice, reason: 'ash <script>x</script>' });
    expect(html).toContain('\\u003cscript>');
    expect(readEngineChoice(html)).toMatchObject({ engine: 'nbe', reason: 'ash <script>x</script>' });
    expect(readEngineChoice('<html></html>')).toBeNull();
    expect(readEngineChoice('<script type="application/json" id="sinter-engine-choice">{bad</script>')).toBeNull();
  });

  it('maps glaze stoichiometry into all 4 physical field regimes', () => {
    expect(glazeChemistryToNbeField({ sio2Al2o3: 3.5, cte: 11.2 }).regime).toBe('crazing-crawl');
    expect(glazeChemistryToNbeField({ sio2Al2o3: 5.4, cte: 7.2, knaoCao: 0.5, ironUmf: 0.2 }).regime).toBe('stull-crystal-ridge');
    expect(glazeChemistryToNbeField({ sio2Al2o3: 12.0, cte: 6.8, knaoCao: 0.3, ironUmf: 0.4 }).regime).toBe('spinodal-phase-pool');
    expect(glazeChemistryToNbeField({ sio2Al2o3: 8.0, cte: 7.0 }).regime).toBe('beer-lambert-strata');
  });
});
