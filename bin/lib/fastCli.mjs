import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { printHelp } from './helpText.mjs';
const libDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(libDir, '..', '..');
const swapLockPath = path.join(repoRoot, 'dist.swap-lock');
const FAST_TAGLINE = 'S1NTR: a tool for coding art.';
const FAST_PROVIDER_NAMES = ['anthropic', 'lmstudio', 'ollama', 'openai', 'minimax', 'glm', 'openrouter'];
const FAST_COMMAND_ALIASES = [
  ['mediums', 'domains'],
  ['score', 'sss-score'],
  ['learn', 'dream'],
  ['motifs', 'compost'],
  ['crossovers', 'gbg'],
  ['autopilot', 'garden'],
  ['promote', 'ship'],
  ['movements', 'islands'],
  ['turning-points', 'phases'],
  ['api', 'bridge'],
  ['session', 'organism'],
  ['titles', 'name'],
  ['vocabulary', 'taxonomy'],
  ['neighbors', 'field frontier'],
  ['breed', 'field interpolate'],
  ['release-check', 'market status'],
  ['events', 'ledger query'],
  ['tasks', 'ledger list'],
  ['surprise', 'emergence'],
];
let packageVersion = null;
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf-8'));
  if (typeof pkg?.version === 'string' && pkg.version.length > 0) packageVersion = pkg.version;
} catch { packageVersion = null; }
let cachedHelpKey = null;
let cachedHelpText = null;
function helpEnvKey() {
  return [
    process.env.FORCE_COLOR ?? '',
    process.stdout.isTTY ? '1' : '0',
    Object.prototype.hasOwnProperty.call(process.env, 'NO_COLOR') ? '1' : '0',
    process.env.TERM ?? '',
    process.env.SINTER_THEME ?? '',
    process.env.SINTER_THEME_MODE ?? '',
    process.env.SINTER_CONFIG_PATH ?? process.env.LIMINAL_CONFIG_PATH ?? '',
  ].join('\0');
}
function renderHelpText() {
  const key = helpEnvKey();
  if (cachedHelpKey === key && cachedHelpText !== null) return cachedHelpText;
  const lines = [];
  const origLog = console.log;
  console.log = (...parts) => { lines.push(parts.join(' ')); };
  try {
    printHelp({ tagline: FAST_TAGLINE, commandAliases: FAST_COMMAND_ALIASES, providerNames: FAST_PROVIDER_NAMES, });
  } finally {
    console.log = origLog;
  }
  cachedHelpKey = key;
  cachedHelpText = `${lines.join('\n')}\n`;
  return cachedHelpText;
}
function writeOut(text, io) {
  if (io && typeof io.write === 'function') { io.write(text); return; }
  if (io && io.stdout && typeof io.stdout.write === 'function') { io.stdout.write(text); return; }
  if (io && typeof io.out === 'function') { io.out(text.endsWith('\n') ? text.slice(0, -1) : text); return; }
  if (io && typeof io.log === 'function') { io.log(text.endsWith('\n') ? text.slice(0, -1) : text); return; }
  process.stdout.write(text);
}
export function dispatchFastCli(argv, io) {
  if (!Array.isArray(argv) || argv.length !== 1) return false;
  if (io === undefined && fs.existsSync(swapLockPath)) return false;
  const arg = argv[0];
  if (arg === '--version' || arg === '-v') {
    if (!packageVersion) return false;
    writeOut(`Sinter v${packageVersion}\n`, io);
    return true;
  }
  if (arg === '--help' || arg === '-h' || arg === 'help') {
    writeOut(renderHelpText(), io);
    return true;
  }
  return false;
}
