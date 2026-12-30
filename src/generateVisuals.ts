import { LLMClient } from './llm/LLMClient.js';
import { PromptLibrary } from './prompts/index.js';
import { validatePrompt } from './utils/validation.js';
import { Logger } from './utils/Logger.js';
import { deriveBriefColorPalette } from './aesthetic/ColorTheoryEngine.js';
function briefSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export interface GenerateVisualsOptions {
  prompt: string;
  audioInput?: { fft?: number[]; bpm?: number; };
  platform?: 'hydra' | 'p5';
  signal?: AbortSignal;
  llm?: LLMClient;
  allowTemplateFallback?: boolean;
}
export interface GenerateVisualsResult { code: string; source: 'llm' | 'template'; }
export async function generateVisuals(
  options: GenerateVisualsOptions
): Promise<GenerateVisualsResult> {
  const { prompt, audioInput, platform = 'hydra', signal, llm } = options;
  const allowTemplateFallback = options.allowTemplateFallback === true;
  validatePrompt(prompt);
  const trimmedPrompt = prompt.trim().toLowerCase();
  let llmFailure: unknown;
  if (LLMClient.isConfigured()) {
    try {
      const code = await generateVisualsLLM(prompt, platform, audioInput, signal, llm);
      if (code) return { code, source: 'llm' };
      llmFailure = new Error('LLM returned no code');
    } catch (err) {
      llmFailure = err;
      Logger.error('generateVisuals', 'LLM generation failed:', err);
    }
  } else { llmFailure = new Error('LLM is not configured'); }
  if (!allowTemplateFallback) {
    const detail = llmFailure instanceof Error ? llmFailure.message : String(llmFailure);
    throw new Error(`Visual generation failed (${detail}); refusing the static template fallback. Pass allowTemplateFallback to opt in.`);
  }
  Logger.info('generateVisuals', `Using opt-in template fallback for platform: ${platform}`);
  if (platform === 'hydra') { return { code: generateHydraCode(trimmedPrompt, !!audioInput, audioInput), source: 'template' }; }
  if (platform === 'p5') { return { code: generateP5Code(trimmedPrompt, !!audioInput, audioInput), source: 'template' }; }
  throw new Error(`Unsupported platform: ${platform}. Use 'hydra' or 'p5'.`);
}
async function generateVisualsLLM(
  prompt: string, platform: string, audioInput?: GenerateVisualsOptions['audioInput'], signal?: AbortSignal, llm?: LLMClient
): Promise<string> {
  const client = llm ?? new LLMClient({ role: 'generator' });
  let systemPrompt: string;
  let userPrompt: string;
  if (platform === 'hydra') {
    const audioContext = audioInput
      ? `Audio context: BPM=${audioInput.bpm}, FFT length=${audioInput.fft?.length || 0}`
      : '';
    const rendered = PromptLibrary.render('hydra.generate', { platform, prompt, audioContext, });
    systemPrompt = rendered.system;
    userPrompt = rendered.user;
  } else {
    const rendered = PromptLibrary.render('p5.generate', { prompt });
    systemPrompt = rendered.system;
    userPrompt = rendered.user;
  }
  const response = await client.generate(systemPrompt, userPrompt, signal);
  if (!response.success || !response.code || response.code.trim().length === 0) { return ''; }
  return response.code.trim();
}
function generateHydraCode(prompt: string, hasAudio: boolean, audioInput?: GenerateVisualsOptions['audioInput']): string {
  const isGlitch = prompt.includes('glitch') || prompt.includes('glitchy') || prompt.includes('pixelate');
  const isReactive = prompt.includes('reactive');
  if (hasAudio && audioInput) {
    const bpm = audioInput.bpm ?? 112;
    const fft = (audioInput.fft && audioInput.fft.length > 0 ? audioInput.fft : [0.2, 0.3, 0.4, 0.25]).slice(0, 16);
    const low = fft.slice(0, 4).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(4, fft.length));
    const mid = fft.slice(4, 10).reduce((a, b) => a + b, 0) / Math.max(1, Math.max(1, fft.slice(4, 10).length));
    const high = fft.slice(10).reduce((a, b) => a + b, 0) / Math.max(1, Math.max(1, fft.slice(10).length));
    const rate = Number(((bpm / 60) * 0.12).toFixed(3));
    const freq = Number((4 + low * 10 + high * 4).toFixed(2));
    return `// bpm=${bpm} fft=[${fft.map(v => v.toFixed(3)).join(', ')}]\nosc(${freq}, ${rate}, ${(0.4 + mid).toFixed(2)}).kaleid(${Math.max(3, Math.round(3 + high * 5))}).modulate(noise(${(2 + mid * 4).toFixed(2)}, ${rate}), ${(0.12 + low * 0.25).toFixed(2)}).layer(shape(4, ${(0.25 + low * 0.25).toFixed(2)}, 0.08).color(${(0.85 + high * 0.15).toFixed(2)}, ${(0.3 + mid * 0.5).toFixed(2)}, ${(0.2 + low * 0.7).toFixed(2)})).saturate(1.35).contrast(1.4).out();`;
  }
  if (isGlitch) {
    const s = briefSeed(prompt);
    return `noise(${3 + (s % 5)}, ${(0.08 + ((s >>> 3) % 10) * 0.015).toFixed(3)}).pixelate(${16 + (s % 24)}, ${20 + ((s >>> 4) % 24)}).modulate(osc(${6 + (s % 8)}, 0.1, 0.8), 0.18).saturate(1.3).contrast(1.35).out();`;
  }
  if (isReactive) { return 'osc(0.1, 0.01, 1).out();'; }
  const s = briefSeed(prompt);
  return `osc(${4 + (s % 9)}, 0.12, ${((s % 10) * 0.1).toFixed(2)}).rotate(0.2, 0.08).modulate(noise(2.4, 0.08), 0.18).saturate(1.3).contrast(1.35).out();`;
}
function generateP5Code(prompt: string, hasAudio: boolean, audioInput?: GenerateVisualsOptions['audioInput']): string {
  const pal = deriveBriefColorPalette(prompt).colors.map(c => c.hex);
  const seed = briefSeed(prompt);
  if (prompt.includes('particle')) return particleP5Code(hasAudio, audioInput, pal, seed);
  if (prompt.includes('galax') || prompt.includes('star') || prompt.includes('space')) return galaxyP5Code(hasAudio, audioInput, pal, seed);
  if (prompt.includes('cellular') || prompt.includes('automata')) return cellularP5Code(pal, seed);
  if (prompt.includes('fract') || prompt.includes('fractal')) return fractalP5Code(pal, seed);
  if (prompt.includes('animat') || prompt.includes('moving')) return animatedP5Code(hasAudio, audioInput, pal, seed);
  if (prompt.includes('mouse') || prompt.includes('interact')) return interactiveP5Code(pal, seed);
  const bpmLine = hasAudio && audioInput?.bpm != null ? `const bpm = ${audioInput.bpm};\n` : '';
  const fftLine = hasAudio && audioInput?.fft?.length ? `const fft = [${audioInput.fft.slice(0, 16).map(v => Number(v.toFixed(4))).join(', ')}];\n` : '';
  return `${bpmLine}${fftLine}const SEED = ${seed};
const PAL = ${JSON.stringify(pal)};
function setup() {
  createCanvas(720, 720);
  randomSeed(SEED);
  noiseSeed(SEED);
}
function draw() {
  background(PAL[0]);
  const t = frameCount * (${hasAudio && audioInput?.bpm != null ? 'bpm / 60 * 0.015' : '0.015'});
  const energy = ${hasAudio && audioInput?.fft?.length ? '(fft[0] || 0.2)' : '0.25'};
  translate(width / 2, height / 2);
  for (let layer = 0; layer < 3; layer++) {
    stroke(PAL[(layer + 2) % PAL.length]);
    noFill();
    beginShape();
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * TWO_PI;
      const r = (90 + layer * 68) + noise(cos(a) + layer, sin(a) + t) * (50 + energy * 80);
      vertex(cos(a + t * (layer % 2 ? -1 : 1)) * r, sin(a + t * (layer % 2 ? -1 : 1)) * r);
    }
    endShape(CLOSE);
  }
  noStroke();
  fill(PAL[3]);
  ellipse(0, 0, 56 + energy * 64, 56 + energy * 64);
}`;
}
function particleP5Code(hasAudio: boolean, audioInput: GenerateVisualsOptions['audioInput'] | undefined, pal: string[], seed: number): string {
  const fftArr = hasAudio && audioInput?.fft?.length ? audioInput.fft.slice(0, 16).map(v => Number(v.toFixed(4))) : [];
  const header = fftArr.length ? `const fft = [${fftArr.join(', ')}];\n` : '';
  return `${header}const PAL = ${JSON.stringify(pal)};
let seedState = ${seed};
function nextRand() { seedState = (seedState + 0x6D2B79F5) >>> 0; let t = Math.imul(seedState ^ (seedState >>> 15), 1 | seedState); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const particles = [];
function setup() {
  createCanvas(720, 720);
  noStroke();
  for (let i = 0; i < 160; i++) {
    particles.push({ x: nextRand() * width, y: nextRand() * height, r: 4 + nextRand() * 14, sp: 0.4 + nextRand() * 1.4, band: i % ${Math.max(1, fftArr.length || 16)} });
  }
}
function draw() {
  background(PAL[0]);
  const t = frameCount * 0.012;
  for (const p of particles) {
    const a = noise(p.x * 0.004, p.y * 0.004, t) * TWO_PI * 2;
    p.x = (p.x + cos(a) * p.sp + width) % width;
    p.y = (p.y + sin(a) * p.sp + height) % height;
    const boost = ${fftArr.length ? '(fft[p.band % fft.length] || 0) * 18' : '0'};
    fill(PAL[1 + (p.band % (PAL.length - 1))]);
    ellipse(p.x, p.y, p.r + boost, p.r + boost);
  }
}`;
}
function galaxyP5Code(hasAudio: boolean, audioInput: GenerateVisualsOptions['audioInput'] | undefined, pal: string[], seed: number): string {
  const bpmLine = hasAudio && audioInput?.bpm ? `const bpm = ${audioInput.bpm};\n` : '';
  return `${bpmLine}const PAL = ${JSON.stringify(pal)};
function setup() { createCanvas(720, 720); randomSeed(${seed}); noiseSeed(${seed}); }
function draw() {
  background(PAL[0]);
  translate(width / 2, height / 2);
  const speed = ${hasAudio && audioInput?.bpm ? 'bpm / 60 * 0.012' : '0.008'};
  for (let i = 0; i < 240; i++) {
    const arm = i % 3;
    const angle = i * 0.14 + arm * (TWO_PI / 3) + frameCount * speed * (1 - i / 500);
    const r = Math.sqrt(i) * 18;
    const d = 2.5 + (i % 5) * 1.4;
    noStroke();
    fill(PAL[1 + (arm % (PAL.length - 1))]);
    ellipse(cos(angle) * r, sin(angle) * r, d, d);
  }
}`;
}
function cellularP5Code(pal: string[], seed: number): string {
  return `const PAL = ${JSON.stringify(pal)};
const CELL = 16;
let cols, rows, grid;
function setup() {
  createCanvas(720, 720);
  randomSeed(${seed});
  cols = Math.floor(width / CELL);
  rows = Math.floor(height / CELL);
  grid = Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => (random() > 0.56 ? 1 : 0)));
}
function draw() {
  background(PAL[0]);
  noStroke();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (grid[y][x]) {
        fill(PAL[1 + ((x + y) % (PAL.length - 1))]);
        rect(x * CELL + 1, y * CELL + 1, CELL - 2, CELL - 2, 3);
      }
    }
  }
  if (frameCount % 6 === 0) {
    const next = grid.map(r => r.slice());
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) n += grid[(y + dy + rows) % rows][(x + dx + cols) % cols];
        next[y][x] = grid[y][x] ? (n === 2 || n === 3 ? 1 : 0) : (n === 3 ? 1 : 0);
      }
    }
    grid = next;
  }
}`;
}
function fractalP5Code(pal: string[], seed: number): string {
  return `const PAL = ${JSON.stringify(pal)};
function setup() { createCanvas(720, 720); randomSeed(${seed}); }
function draw() {
  background(PAL[0]);
  noFill();
  drawCircle(width / 2, height / 2, 280, 0);
}
function drawCircle(x, y, r, depth) {
  stroke(PAL[(depth + 1) % PAL.length]);
  strokeWeight(Math.max(1, 3 - depth * 0.4));
  ellipse(x, y, r);
  if (r > 22 && depth < 5) {
    const drift = sin(frameCount * 0.01 + depth) * r * 0.06;
    drawCircle(x + r / 2 + drift, y, r / 2, depth + 1);
    drawCircle(x - r / 2 - drift, y, r / 2, depth + 1);
    drawCircle(x, y - r * 0.45, r * 0.42, depth + 1);
  }
}`;
}
function animatedP5Code(hasAudio: boolean, audioInput: GenerateVisualsOptions['audioInput'] | undefined, pal: string[], seed: number): string {
  const fftArr = hasAudio && audioInput?.fft?.length ? audioInput.fft.slice(0, 16).map(v => Number(v.toFixed(4))) : [];
  const header = `${hasAudio && audioInput?.bpm ? `const bpm = ${audioInput.bpm};\n` : ''}${fftArr.length ? `const fft = [${fftArr.join(', ')}];\n` : ''}`;
  return `${header}const PAL = ${JSON.stringify(pal)};
function setup() { createCanvas(720, 720); randomSeed(${seed}); }
function draw() {
  background(PAL[0]);
  const t = frameCount * 0.02${fftArr.length ? ' + (fft[0] || 0) * 0.6' : ''};
  translate(width / 2, height / 2);
  for (let ring = 0; ring < 3; ring++) {
    const count = 5 + ring * 3;
    for (let i = 0; i < count; i++) {
      push();
      rotate(t * (ring % 2 ? -0.7 : 1) + i * TWO_PI / count);
      translate(80 + ring * 78, 0);
      fill(PAL[1 + ((ring + i) % (PAL.length - 1))]);
      noStroke();
      const s = 20 + ring * 6${fftArr.length ? ' + (fft[(i + ring) % fft.length] || 0) * 28' : ''};
      ellipse(0, 0, s, s);
      pop();
    }
  }
}`;
}
function interactiveP5Code(pal: string[], seed: number): string {
  return `const PAL = ${JSON.stringify(pal)};
let bgIndex = 0;
function setup() { createCanvas(720, 720); randomSeed(${seed}); background(PAL[0]); }
function draw() {
  if (mouseIsPressed) {
    fill(PAL[1 + (frameCount % (PAL.length - 1))]);
    noStroke();
    const r = 14 + sin(frameCount * 0.1) * 8;
    ellipse(mouseX, mouseY, r, r);
  }
}
function mousePressed() {
  bgIndex = (bgIndex + 1) % PAL.length;
  background(PAL[bgIndex]);
}`;
}
