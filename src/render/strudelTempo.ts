export const STRUDEL_TEMPO_JS = `(function (g) {
  function setBpm(value) {
    var v = Number(value);
    if (typeof g.setcps !== 'function' || !isFinite(v) || v <= 0) return undefined;
    return g.setcps(v / 240);
  }
  if (typeof g.bpm !== 'function') g.bpm = setBpm;
  if (typeof g.setbpm !== 'function') g.setbpm = setBpm;
})(globalThis);`;
export const STRUDEL_TEMPO_SCRIPT = `<script>${STRUDEL_TEMPO_JS}</script>`;
