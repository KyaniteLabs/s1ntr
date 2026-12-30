import { P5_CDN, P5_SOUND_CDN } from '../constants/index.js';
import { scriptSafe } from './scriptEmbed.js';
import { resolveActiveHauteAtelierTheme } from '../config/HauteAtelierThemes.js';
interface GenerateHTMLOptions { code: string; title?: string; includeP5Sound?: boolean; bodyStyle?: string; fullscreen?: boolean; }
export function generateHTML(options: GenerateHTMLOptions): string {
  const active = resolveActiveHauteAtelierTheme();
  const t = active.tokens;
  const spec = active.spec;
  const {
    code,
    title = 'p5.js Sketch',
    includeP5Sound = false,
    bodyStyle = `margin: 0; padding: 0; display: flex; justify-content: center; align-items: center; min-height: 100vh; background: ${t.bgVoid}; color: ${t.text}; font-family: ${spec.fontBody};`,
    fullscreen = false,
  } = options;
  const escaped = scriptSafe(code);
  const p5SoundScript = includeP5Sound
    ? `\n    <script src="${P5_SOUND_CDN}"></script>`
    : '';
  const usesWebAudio = /AudioContext|createOscillator|p5\.sound/i.test(code);
  const soundComment = usesWebAudio
    ? '\n    <!-- Sound may require user click to start (browser policy). -->'
    : '';
  const container = fullscreen ? '' : '\n    <main>';
  return `<!DOCTYPE html>
<html lang="en" data-sinter-theme="${active.system}" data-sinter-mode="${active.polarity}">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${title}</title>
    <script src="${P5_CDN}"></script>${p5SoundScript}
    <style>
        :root { color-scheme: ${active.polarity}; }
        body {
            ${bodyStyle}
        }
        ${fullscreen ? 'canvas { display: block; }' : `main { border: 1px solid ${t.lineStrong}; border-radius: ${spec.radiusPanelPx}px; background: ${t.bgDeep}; box-shadow: ${t.rabbetShadow}; overflow: hidden; }`}
    </style>
</head>
<body>${soundComment}${container}
        <script>
${escaped}
        </script>
    ${fullscreen ? '' : '</main>'}
</body>
</html>`;
}
