import fs from 'fs';
import path from 'path';
import os from 'os';
function resolveCliHelpAnsi() {
  const force = process.env.FORCE_COLOR;
  const enabled = force === '0'
    ? false
    : (typeof force === 'string' && force !== '')
      || (Boolean(process.stdout.isTTY) && !Object.prototype.hasOwnProperty.call(process.env, 'NO_COLOR') && process.env.TERM !== 'dumb');
  if (!enabled) return { h: (s) => s, a: (s) => s, swatch: '🎨 ' };
  const palettes = {
    'dichroic-veil': { light: ['\x1b[38;2;75;45;86m', '\x1b[38;2;95;67;38m'], dark: ['\x1b[38;2;143;210;200m', '\x1b[38;2;220;185;235m'], def: 'light' },
    'oribe-cascade': { light: ['\x1b[38;2;12;62;150m', '\x1b[38;2;36;112;82m'], dark: ['\x1b[38;2;134;200;255m', '\x1b[38;2;84;201;154m'], def: 'light' },
    'garnet-nocturne': { light: ['\x1b[38;2;59;66;77m', '\x1b[38;2;130;32;46m'], dark: ['\x1b[38;2;216;223;232m', '\x1b[38;2;242;176;183m'], def: 'dark' },
  };
  const aliases = { '01': 'dichroic-veil', '1': 'dichroic-veil', veil: 'dichroic-veil', 'dichroic-veil': 'dichroic-veil', '02': 'oribe-cascade', '2': 'oribe-cascade', oribe: 'oribe-cascade', 'oribe-cascade': 'oribe-cascade', '03': 'garnet-nocturne', '3': 'garnet-nocturne', garnet: 'garnet-nocturne', 'garnet-nocturne': 'garnet-nocturne' };
  let persisted = null;
  try {
    const cfgPath = process.env.SINTER_CONFIG_PATH || process.env.LIMINAL_CONFIG_PATH || path.join(process.env.HOME || process.env.USERPROFILE || os.homedir(), '.sinter', 'config.json');
    persisted = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'))?.theme ?? null;
  } catch (err) { console.debug('[sinter] best-effort step failed (bin/sinter):', err); }
  const sys = aliases[String(process.env.SINTER_THEME || persisted?.system || '').trim().toLowerCase()] || 'dichroic-veil';
  const rawMode = String(process.env.SINTER_THEME_MODE || persisted?.polarity || '').trim().toLowerCase();
  const entry = palettes[sys];
  const mode = (rawMode === 'light' || rawMode === 'dark') ? rawMode : entry.def;
  const [accent, action] = entry[mode];
  return {
    h: (s) => `\x1b[1m${accent}${s}\x1b[39m\x1b[22m`,
    a: (s) => `${action}${s}\x1b[39m`,
    swatch: `${accent}■\x1b[39m `,
  };
}
export function printHelp({ tagline, commandAliases, providerNames }) {
  const cli = resolveCliHelpAnsi();
  console.log('');
  console.log(cli.swatch + cli.h(tagline));
  console.log('');
  console.log(cli.a('USAGE:'));
  console.log('  sinter [options] <command> [args]');
  console.log('  sinter "natural language prompt"');
  console.log('');
  console.log(cli.a('COMMAND ALIASES:'));
  for (const [alias, target] of commandAliases) console.log(`  ${alias.padEnd(20)} ${target}`);
  console.log('  learn study/reserve/pick-best/verify/stack = dream run/transfer/autoseal/guard/compound');
  console.log('  motifs mine/list/evolve = compost digest/seeds list/soup');
  console.log('  mediums check/list, autopilot balance/curate, promote --undo, titles make/budget');
  console.log('  judge compare, judge --round <2|3>, self-improve scan/run, prompt next/from-graph');
  console.log('  --reference = --ref, --energy = --arc, --hits = --cues, --record = --learn');
  console.log('  --swarm-mode blended = --swarm-mode hybrid');
  console.log('');
  console.log(cli.a('COMMANDS:'));
  console.log('  <prompt>                    Natural-language creative request (no magic verb required)');
  console.log('  generate, gen, g <prompt>   Create art/code from prompt');
  console.log('  bridge [port]               Start TUI bridge server (default: 3000)');
  console.log('  studio                     Launch GUI workbench (backend + browser app)');
  console.log('  provider <help|list|status> Show provider setup and missing key diagnostics');
  console.log('  serve, s [port]             Start preview server (default: 3456)');
  console.log('  list, ls                    Show saved sketches');
  console.log('  compost <subcommand>        Compost Mill: add, digest, soup, seeds, status');
  console.log('  swarm <run|sessions|label>  Use Sinter swarm (5 default personas) for generation + human gold labels');
  console.log('  composite                   Analyze composition spec and generate layer plan');
  console.log('  compose --prompt "<idea>"     Assemble layers; --regenerate-layer <id> replaces one');
  console.log('  campaign-owner-decision-start  Start a host-sealed governed revision comparison');
  console.log('  campaign-owner-decision        Finalize a completed governed owner decision');
  console.log('  campaign-continue              Resume the server-owned governed campaign continuation');
  console.log('  live-music                  Generate a live AV set (Strudel music + Hydra visuals)');
  console.log('  chat reflect                Distill persisted Studio chats into lessons (interactive chat was retired: use sinter studio)');
  console.log('  git <subcommand>            Git integration: status, log, diff, branch, commit, init');
  console.log('  fix <file|description>      Auto-fix code issues with LLM assistance');
  console.log('  compact [--execute] [--root <path>]  Reclaim ~/.sinter state (dry-run default)');
  console.log('  ledger query                Query telemetry event ledger (--event --role --model --since --limit)');
  console.log('  ledger <subcommand>         Task ledger: list, show, run, verify, accept, reject, status');
  console.log('  site seed [--slots <n>]     Seed starter slots (required before first evolve)');
  console.log('  site evolve                 Run the living website evolution daemon');
  console.log('  self-improve gauntlet       Run static self-improvement routing gauntlet (--live runs one real bounded pass in a sandbox)');
  console.log('  domains gauntlet            Run preserved creative-domain gauntlet');
  console.log('  model audition <model>      Dry-run model assimilation audition');
  console.log('  release <gate|receipt>      Run Wave 7 owner-release truth or write its terminal receipt');
  console.log('  organism <inspect|react|context>  Inspect or act on shared Studio/CLI causal state');
  console.log('  improve <scan|run>          Diagnose repair, hardening, and optimization proposals');
  console.log('  quality <subcommand>       Quality gate: run, gate');
  console.log('  budget status              Show per-endpoint spend caps (~/.sinter/provider-budgets.json)');
  console.log('  market status              Print the release-truth report; exit 0 only when release-ready');
  console.log('  market smoke [--repo-root <dir>]  One provider call that must return p5 code; writes the smoke receipt market status reads');
  console.log('  readiness status            Alias of market status');
  console.log('  archive <subcommand>      Archive: inspect, lineage, branch, list');
  console.log('  preferences <subcommand>  Preferences: export, stats, train, model');
  console.log('  taste <train|eval|ingest>   Train or evaluate the taste model, or import observations and signed owner likes');
  console.log('  rescore [--all|--floors] [--domain <list>] [--persist] [--max-provider-calls <n>]  Re-score archive entries');
  console.log('  learn-from-existing-art      Inventory finished art and replay verified Create evidence; --dry-run, --with-model-calls');
  console.log('  judgment compare            Governed blind rendered comparison');
  console.log('  owner-review --run <dir> --decision <accepted|rejected> --feedback "<text>"  Submit a signed governed owner review for Dream intake (alias: dream review)');
  console.log('  dream review --run <dir> --decision <accepted|rejected> --feedback "<text>"  Alias of owner-review for governed Dream intake');
  console.log('  dream run <command.json>    Run canonical admitted-evidence research');
  console.log('  dream transfer <command.json>  Run host-composed holdout transfer');
  console.log('  dream activate <command.json>  Consolidate validated independent transfers');
  console.log('  dream rollback <digest> <why>  Retract an activated lesson (next --teach uses the previous one)');
  console.log('  dream autoseal --judge <id> --out <dir>  Seal top-scored accepted Creates as parent groups (owner rule: top score)');
  console.log('  dream guard --scheduled f --incumbent f --candidate f [--min-gain 0.03]  Fail-closed promotion gate (exit 0 promote, 4 keep incumbent, 5 error)');
  console.log('  garden <subcommand>         Autonomous gardener: status, rebalance, start, stop, tend [budget]');
  console.log('  ship <garden|rollback>      Garden promotion tier: stage/promote policy changes behind a regression gate, roll back by id');
  console.log('  emergence <score|probe>     Score or probe emergence for a text or file output');
  console.log('  tv-export <artifact> [-o f.mp4] [--seconds 8]  Record a looping 1080p H.264 clip + manifest for TV preview');
  console.log('  sss-score <artifact>        SPU-2.0 scorecard: literal 0..10 axes, two distinct judges minimum + temporal probe (exit 2 on blank artifact)');
  console.log('  gbg [--index|--move]        Glass Bead Game: bead index, cross-domain threads, one move per wave')
  console.log('  name                        Elixis plates for champions and moves + semantic thread confirmation')
  console.log('  taxonomy [--json|--no-write] Grow the Elixis taxonomy from the name log: coined-vs-accepted rates, lexical clusters, style axes per domain')
  console.log('  theme <status|list|set|mode|css>  Select Haute Atelier UI design system and Light/Dark polarity')
  console.log('  rescue [rejects-dir]        Salvage rejected generations: mechanical recovery + bounded LLM repair; reports the false-kill rate');
  console.log('  fs <artifacts|refs|runs>    Inspect Sinter content store: artifacts, refs, runs');
  console.log('  demo creative-codex         Run the Creative Codex demo scenario');
  console.log('  prompt synthesize           Synthesize a prompt from a node graph (--input <graph.json>)');
  console.log('  report cognition            Show creative body and cognitive architecture atlas');
  console.log('  rotation <seat|report>   Standing rotation batteries (#401): generator|evaluator|harness|chat|report');
  console.log('  mece <manifest|inventory|diagnose|budget>  UMD-V2 MECE inventory/diagnose');
  console.log('  image validate <path>   Validate/stage image attachment (F5/I1; alias: image:validate)');
  console.log('  report <subcommand>         Other reports: fitness, provenance, archive, garden, readiness');
  console.log('');
  console.log(cli.a('OPTIONS:'));
  console.log('  --prompt, -p <text>         Prompt for generation');
  console.log('  --max-iterations, -m <num>  Max iterations for judge-driven revision (generate accepts 1-5; default 1)');
  console.log('  --loops <N>                 generate: N governed improvement loops in one run (1-12); loop k+1 edits loop k using its code, frames and judge critique');
  console.log('  --lane batch --batch-file <prompts.json> --batch-model <claude-...> --budget-usd <N>');
  console.log('                              generate: Anthropic Message Batches (half price), generation only; judges stay on their own model. Needs ANTHROPIC_API_KEY in env.');
  console.log('                              Cumulative cap across runs; --dry-run prints the worst-case estimate and submits nothing; re-run the same command to resume.');
  console.log('                              Also: --batch-effort low|medium|high|xhigh|max, --batch-max-tokens N (32000), --batch-margin PCT (10), --batch-concurrency N, --batch-retries N');
  console.log('  --medium <name>             Same as --domain (new name)');
  console.log('  --max-provider-calls <num>  Shared cap across nested provider attempts');
  console.log('  --teach <scope>             Teach governed generate with the latest active activated knowledge for scope (visual|motion)');
  console.log('  notation encode|decode <file>  Compress a swarm prompt to ~tokens or expand it back');
  console.log('  fragments categories|constraint|seed|search <q>  Browse the curated fragment archive (personas, constraints, prompt seeds)');
  console.log('  capabilities <probes.json>     Classify held provider-surface probe results: attested, unattested or denied (--max-age-ms N)');
  console.log('  garden experiment <file.json>  A/B two garden policies from recorded metrics (winner + confidence)');
  console.log('  --w9-brief <list|temporal|narrative|information>  (compose) build one of the three frozen Wave 9 multi-node briefs');
  console.log('  --concept-graph <file.json> Rewrite the request as a structured brief from a concept graph (ideas + how they relate)');
  console.log('  --revise-from <run dir>     Edit the previous loop\'s piece: its source, judge critique and frames ride in the brief (with --revise-loop N --revise-of M)');
  console.log('  --attempt <id>              Name this sampling attempt (best-of-N): distinct ids make distinct Creates, the same id replays');
  console.log('  --parent <artifactId>       Record this generation as a branch of an artifact in the lineage store');
  console.log('  --retry-unknown             Retry an unknown outcome (may bill twice). With loops, add =N to retry only loop N in place');
  console.log('  --reasoning <level>         Reasoning level for every model call: none|low|medium|high|xhigh|max');
  console.log('  --domain <name>             Force a creative domain (else auto-detected from the prompt)');
  console.log('  --output, -o <path>         Output directory (relative to project or inside ~/.sinter)');
  console.log('  --output-mode <mode>        svg only: standalone (default) or fragment (inline <svg> for a host page)');
  console.log('  --ref <path>                Reverse mode: a reference (audio, image, video with its soundtrack, svg diagram, text); repeatable. Never sent to a provider');
  console.log('  --arc <file>                Reverse mode: energy arc as .json, .svg, or an image (an image is downscaled, then read by the vision model)');
  console.log('  --duration <seconds>        Reverse mode: exact length; tone/strudel output is rendered, measured and revised once (needs a browser). Arc "ending":"phrase-out" skips the final hit');
  console.log('  --cues <cues.json>          Reverse mode: hit/drop/cut cues to land at exact times');
  console.log('  --tokens <a,b,...>          fragment: host CSS custom properties to colour with, e.g. art-red,art-ink');
  console.log('  --container <WxH>           fragment: target container size in CSS px, e.g. 320x80');
  console.log('  --motion <m>                fragment: none (default), hover or loop; the host animates, the SVG stays static');
  console.log(`  --provider <name>           LLM provider for --configure (${providerNames.join(', ')}); generate uses config seats`);
  console.log('  --model <name>              Model name for --configure [not with generate]');
  console.log('  --configure                 Set up provider config (recommended: Anthropic; local providers are explicit)');
  console.log('  --recent [n]                Show recent prompts (default: 10)');
  console.log('  --favorite <prompt>         Add prompt to favorites');
  console.log('  --favorites                 List favorite prompts');
  console.log('  --mode <mode>              Mode: live-music (Live AV Strudel + Hydra to --output)');
  console.log('  --learn                     Compile domain learning lessons into governed generate via GovernedCreativeTeachingCompiler');
  console.log('  --swarm-mode <mode>        Swarm mode: competitive, hybrid, ring, mesh (default: hybrid)');
  console.log('  --swarm-rounds <num>       Max swarm rounds (default: 10)');
  console.log('  --session-dir <path>       Swarm session dir (default: ~/.sinter/swarm/sessions)');
  console.log('  --ledger <path>            Calibration ledger (default: ~/.sinter/calibration/voting-calibration.json)');
  console.log('  --winner <index|personaId> Swarm label pick (skips the blind prompt)');
  console.log('  --no-label                 Run a swarm without prompting for a label');
  console.log('  --reveal                   Show persona/model names before a swarm pick (debug only)');
  console.log('  --all                      Include labelled swarm sessions in listings');
  console.log('  --fast-model <name>        Primary/fast model for dual-mode (e.g., qwen3.5:9b)');
  console.log('  --powerful-model <name>     Secondary/powerful model (e.g., qwen3:30b-a3b)');
  console.log('  --routing-mode <mode>       Dual-model routing: cascade, speculative, ensemble, specialized');
  console.log('  --confidence-threshold <n>  Cascade escalation threshold (0-1, default: 0.8)');
  console.log('  --gates-passed              For improve scan: report improve mode after external gates pass');
  console.log('  --verbose, -v               Verbose output (when passed with a command)');
  console.log('  --music-to-visual           With live-music: generate the visuals from the measured tempo and spectrum of the music');
  console.log('  --theory                    With live-music: add the theory engines\' key, scale, rhythm and chords for the mood to the model brief');
  console.log('  --voice-file <path>         Recording whose colour, motion, shape and energy shape the piece (sinter generate)');
  console.log('  --error <text>              Error description for fix command');
  console.log('  --test-failures             Auto-detect and fix test failures');
  console.log('  --test-file <path>          Fix based on specific test file pattern');
  console.log('  --dry-run                   Show what would be fixed without making changes');
  console.log('                              With release gate: report Level 6 candidate gates without requiring live receipts');
  console.log('  --confirm <auto|ask|never>  Confirmation level for fix command (default: ask)');
  console.log('  --help, -h                  Show this help message');
  console.log('  --version, -v               Show version (when passed alone: sinter -v)');
  console.log('');
  console.log('EXAMPLES:');
  console.log('  sinter "icebergs dancing in the sky"');
  console.log('  sinter --prompt "blue particles"');
  console.log('  sinter --configure --provider lmstudio && sinter --prompt "red circles"   # --provider selects the seat for --configure only');
  console.log('  sinter --configure');
  console.log('  sinter serve 3456');
  console.log('  sinter list');
  console.log('');
}
export function printFixUsage() {
  console.error('Usage: sinter fix <file|description> [--error <text>] [--dry-run] [--confirm auto|ask|never]');
  console.error('       sinter fix --test-failures [--test-file <path>] [--dry-run] [--confirm auto|ask|never]');
}
