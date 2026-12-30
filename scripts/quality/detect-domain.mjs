export function isAudioCode(code) {
  if (/\b(?:bpm|setcpm|setBpm|cps)\s*\(/.test(code)) return true;
  const miniNotation = /\b(?:s|note|sound)\s*\(\s*["'`]/.test(code) && /\.out\s*\(/.test(code);
  const hydraSource = /\b(?:osc|src|gradient|solid|voronoi)\s*\(/.test(code);
  return miniNotation && !hydraSource;
}
export function detectDomain(code) {
  if (/^\s*</.test(code) || /<svg[\s>]/i.test(code)) return 'svg';
  if (/gl_FragColor|precision\s+(?:highp|mediump|lowp)|void\s+main\s*\(/.test(code)) return 'shader';
  if (/\bTHREE\.|new\s+Scene\(|WebGLRenderer/.test(code)) return 'three';
  if (isAudioCode(code)) return 'audio';
  if (/\bosc\(|\.out\(|\bsrc\(\s*o\d|noise\([^)]*\)\.|hydra/i.test(code)) return 'hydra';
  return 'p5';
}
