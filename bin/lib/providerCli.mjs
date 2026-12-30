import fs from 'fs';
import path from 'path';
import net from 'node:net';
export const CLI_PROVIDER_DEFAULTS = {
  anthropic: {
    label: 'Anthropic (Claude)',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-6',
    requiresKey: true,
    apiKeyEnv: 'ANTHROPIC_API_KEY',
  },
  lmstudio: {
    label: 'LM Studio',
    baseUrl: 'http://localhost:1234/v1',
    model: 'local-model',
    requiresKey: false,
  },
  ollama: {
    label: 'Ollama',
    baseUrl: 'http://localhost:11434',
    model: 'llama3.2',
    requiresKey: false,
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-5.4',
    requiresKey: true,
    apiKeyEnv: 'OPENAI_API_KEY',
  },
  minimax: {
    label: 'MiniMax',
    baseUrl: 'https://api.minimax.io/anthropic', // international token-plan endpoint (China uses api.minimaxi.com)
    model: 'MiniMax-M3',
    requiresKey: true,
    apiKeyEnv: 'MINIMAX_API_KEY',
  },
  glm: {
    label: 'GLM',
    baseUrl: 'https://api.z.ai/api/anthropic',
    model: 'GLM-5v-turbo',
    requiresKey: true,
    apiKeyEnv: 'GLM_API_KEY',
  },
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'deepseek/deepseek-v4.1-flash-1017', // aggregator: DeepSeek V4.1 Flash 1017 or free models only
    requiresKey: true,
    apiKeyEnv: 'OPENROUTER_API_KEY',
  },
  // Kimi and Moonshot are not offered: Kimi runs only through kimi-cli (owner policy 2026-11-09).
};
export const CLI_PROVIDER_NAMES = Object.keys(CLI_PROVIDER_DEFAULTS);
export function resolveCliProvider(value) {
  if (!value) return undefined;
  const normalized = value.toLowerCase();
  return CLI_PROVIDER_DEFAULTS[normalized] ? normalized : undefined;
}
export function sinterHomeDir() { return path.join(process.env.HOME || process.env.USERPROFILE || '.', '.sinter'); }
export function sinterConfigPath() {
  const override = (process.env.SINTER_CONFIG_PATH ?? process.env.LIMINAL_CONFIG_PATH)?.trim();
  return override || path.join(sinterHomeDir(), 'config.json');
}
export function organismStatePath() { return process.env.SINTER_ORGANISM_STATE_PATH || path.join(sinterHomeDir(), 'organism', 'owner-reactions.json'); }
export async function setProviderKey(providerKey, apiKey, { model, baseUrl, activate } = {}) {
  const defaults = CLI_PROVIDER_DEFAULTS[providerKey];
  if (!defaults) throw new Error(`Unknown provider: ${providerKey} (one of: ${CLI_PROVIDER_NAMES.join(', ')})`);
  const cfgPath = sinterConfigPath();
  const block = { baseUrl: baseUrl || defaults.baseUrl, model: model || defaults.model, };
  if (apiKey) block.apiKey = apiKey;
  const update = { providers: { [providerKey]: block } };
  if (activate) {
    update.defaultProvider = providerKey;
    const roleBlock = { provider: providerKey, ...block };
    update.roles = { generator: roleBlock };
  }
  const { updateConfig } = await import('../../dist/config/ConfigLoader.js');
  const result = await updateConfig(update, cfgPath);
  if (result.isErr()) throw result.error;
  return { cfgPath, model: block.model, baseUrl: block.baseUrl, activated: !!activate };
}
export function printProviderHelp() {
  console.log('');
  console.log('🔌 Sinter Provider Setup');
  console.log('');
  console.log('USAGE:');
  console.log('  sinter provider help');
  console.log('  sinter provider list');
  console.log('  sinter provider status');
  console.log('  sinter provider set-key <name> [<API_KEY>] [--base-url <url>] [--model <id>] [--use]');
  console.log('  sinter provider provision-glm-coding-plan --seat-id <id> --expires-at <iso> --owner-private-key <path> --owner-public-key <path> --confirm-owner-authorized-subscription');
  console.log('  sinter --configure --provider <name>');
  console.log('');
  console.log('PROVIDERS:');
  for (const [name, provider] of Object.entries(CLI_PROVIDER_DEFAULTS)) {
    const keyHint = provider.requiresKey && provider.apiKeyEnv
      ? `requires ${provider.apiKeyEnv}`
      : 'no API key required';
    console.log(`  ${name.padEnd(10)} ${provider.label.padEnd(13)} model=${provider.model} (${keyHint})`);
  }
  console.log('');
  console.log('EXAMPLES:');
  console.log('  sinter --configure --provider lmstudio');
  console.log('  sinter provider set-key minimax sk-... --use   # MiniMax-M3, international endpoint, made active');
  console.log('  sinter provider set-key glm <KEY> --use && sinter "make a p5 sketch"   # generate uses the configured seat, not a per-run --provider');
  console.log('  sinter provider status');
  console.log('');
}
export function printProviderList() {
  console.log('');
  console.log('Available Sinter providers:');
  for (const name of CLI_PROVIDER_NAMES) {
    const provider = CLI_PROVIDER_DEFAULTS[name];
    console.log(`  ${name.padEnd(10)} ${provider.label} (${provider.baseUrl})`);
  }
  console.log('');
}
export function readSinterConfig() {
  const p = sinterConfigPath();
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${p} is not valid JSON (${message}). Refusing to run with defaults; move it aside (mv "${p}" "${p}.bak") or fix the JSON, then re-run.`);
  }
}
export function savedKeyFor(name, config) {
  const fromProvider = config.providers?.[name]?.apiKey;
  const fromRole = ['generator', 'evaluator', 'harness'] .map((r) => config.roles?.[r]) .find((role) => role?.provider === name && role?.apiKey)?.apiKey;
  return Boolean(fromProvider || fromRole);
}
export function probeLocalEndpoint(baseUrl, timeoutMs = 300) {
  return new Promise((resolve) => {
    let url;
    try { url = new URL(baseUrl); } catch { resolve(false); return; }
    const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
    const socket = net.connect({ host: url.hostname, port });
    let settled = false;
    const done = (ok) => { if (settled) return; settled = true; socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}
export async function printProviderStatus() {
  const config = readSinterConfig();
  const names = Object.keys(CLI_PROVIDER_DEFAULTS);
  let seat = null;
  try { const { LLMClient: Client } = await import('../../dist/llm/LLMClient.js'); await Client.loadRoles(); seat = Client.getResolvedRoleConfig('generator'); } catch (e) { if (process.env.SINTER_DEBUG_STATUS) console.error(e); }
  const { resolveStatusRoute } = await import('../../dist/cli/providerStatusRoute.js');
  const route = resolveStatusRoute(seat, config.defaultProvider, names.map((n) => ({ name: n, baseUrl: CLI_PROVIDER_DEFAULTS[n].baseUrl })));
  const active = route.activeName;
  const urlFor = (name) => (name === active && route.probeUrl) ? route.probeUrl : CLI_PROVIDER_DEFAULTS[name].baseUrl;
  const seatUp = route.probeUrl && seat?.apiKey === undefined ? await probeLocalEndpoint(route.probeUrl) : null;
  const reachable = new Map(await Promise.all(names.map(async (name) => { const provider = CLI_PROVIDER_DEFAULTS[name]; if (provider.requiresKey) return [name, true]; return [name, await probeLocalEndpoint(urlFor(name))]; })));
  console.log('');
  console.log('Sinter provider readiness:');
  for (const [name, provider] of Object.entries(CLI_PROVIDER_DEFAULTS)) {
    const hasKey = Boolean(process.env[provider.apiKeyEnv]) || savedKeyFor(name, config);
    const configured = !provider.requiresKey || hasKey;
    const status = !configured
      ? `missing key (set with: sinter provider set-key ${name} <KEY>)`
      : reachable.get(name) === false
        ? `not reachable at ${urlFor(name)}`
        : 'ready';
    const activeMark = name === active ? ' (active)' : '';
    console.log(`  ${name.padEnd(10)} ${status}${activeMark}`);
  }
  if (route.seatLine) console.log('\n' + route.seatLine + (seatUp === null ? '' : seatUp ? ' (reachable)' : ' (not reachable)'));
  if (route.mismatchNote) console.log(route.mismatchNote);
  console.log('');
  console.log('Set a key with `sinter provider set-key <name> <KEY> --use`.');
  console.log('');
}
export function hasConfiguredProviderKey(name, flags = {}) {
  const provider = CLI_PROVIDER_DEFAULTS[name];
  if (!provider?.requiresKey) return true;
  if (flags.apiKey || process.env.LLM_API_KEY || process.env.LIMINAL_LLM_API_KEY || process.env.SINTER_LLM_API_KEY) return true;
  if (provider.apiKeyEnv && process.env[provider.apiKeyEnv]) return true;
  return savedKeyFor(name, readSinterConfig());
}
export function providerNameFromBaseUrl(baseUrl) {
  if (!baseUrl) return undefined;
  const normalized = String(baseUrl).toLowerCase();
  return CLI_PROVIDER_NAMES.find((name) => { const defaults = CLI_PROVIDER_DEFAULTS[name]; return defaults.baseUrl && normalized.startsWith(defaults.baseUrl.toLowerCase()); });
}
export function providerForGenerationPreflight(flags = {}) {
  if (flags.provider) return resolveCliProvider(flags.provider);
  const config = readSinterConfig();
  if (config.defaultProvider && CLI_PROVIDER_DEFAULTS[config.defaultProvider]) return config.defaultProvider;
  const configuredBaseUrl = process.env.LIMINAL_LLM_BASE_URL || process.env.SINTER_LLM_BASE_URL;
  const providerFromEndpoint = providerNameFromBaseUrl(configuredBaseUrl);
  if (providerFromEndpoint) return providerFromEndpoint;
  const keyedProvider = CLI_PROVIDER_NAMES.find((name) => { const provider = CLI_PROVIDER_DEFAULTS[name]; return provider.requiresKey && provider.apiKeyEnv && process.env[provider.apiKeyEnv]; });
  return keyedProvider || 'anthropic';
}
export async function missingProviderKeyMessageForGeneration(flags = {}) {
  try {
    const { generatorRoleNeedsNoKey } = await import('../../dist/cli/generationKeyPreflight.js');
    const { LLMClient: Client } = await import('../../dist/llm/LLMClient.js');
    if (generatorRoleNeedsNoKey(Client.getResolvedRoleConfig('generator'))) return null;
  } catch { /* fall through to the sniff */ }
  const providerName = providerForGenerationPreflight(flags);
  const provider = providerName ? CLI_PROVIDER_DEFAULTS[providerName] : undefined;
  if (!providerName || !provider?.requiresKey || hasConfiguredProviderKey(providerName, flags)) return null;
  const keyHint = provider.apiKeyEnv || 'the provider API key env var';
  return [
    `Missing API key for ${providerName}.`,
    `Set ${keyHint} or run: sinter provider set-key ${providerName} <KEY> --use`,
  ].join(' ');
}
export async function handleProviderCommand({ cmdArgs, flags }) {
  const subCmd = cmdArgs[0] || 'help';
  if (subCmd === 'help' || subCmd === '--help' || subCmd === '-h') {
    printProviderHelp();
    process.exit(0);
  }
  if (subCmd === 'list') {
    printProviderList();
    process.exit(0);
  }
  if (subCmd === 'status') {
    await printProviderStatus();
    process.exit(0);
  }
  if (subCmd === 'provision-glm-coding-plan') {
    const required = [flags.seatId, flags.expiresAt, flags.ownerPrivateKey, flags.ownerPublicKey];
    if (!flags.confirmOwnerAuthorizedSubscription || required.some((value) => typeof value !== 'string' || !value.trim())) {
      console.error('Usage: sinter provider provision-glm-coding-plan --seat-id <id> --expires-at <iso> --owner-private-key <path> --owner-public-key <path> --confirm-owner-authorized-subscription');
      process.exit(1);
    }
    try {
      const { runGLMCodingPlanProvision } = await import('../../dist/cli/GLMCodingPlanProvision.js');
      const result = runGLMCodingPlanProvision({
        confirmedOwnerAuthorizedSubscription: true, seatId: flags.seatId,
        expiresAt: flags.expiresAt, ownerPrivateKeyPath: flags.ownerPrivateKey,
        ownerPublicKeyPath: flags.ownerPublicKey,
      });
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    } catch (error) {
      console.error('GLM coding-plan provisioning failed: ' + (error.message || error));
      process.exit(1);
    }
  }
  if (subCmd === 'set-key') {
    const providerKey = resolveCliProvider(cmdArgs[1]);
    const apiKey = cmdArgs[2];
    const model = flags.model;
    const baseUrl = flags.baseUrl;
    const activate = !!flags.use;
    const keyRequired = providerKey ? CLI_PROVIDER_DEFAULTS[providerKey].requiresKey : true;
    if (!providerKey || (keyRequired && !apiKey)) {
      console.error('Usage: sinter provider set-key <provider> [<API_KEY>] [--base-url <url>] [--model <id>] [--use]');
      console.error(`Providers: ${CLI_PROVIDER_NAMES.join(', ')}`);
      console.error('  Cloud:  sinter provider set-key minimax sk-... --use');
      console.error('  Local:  sinter provider set-key ollama --base-url http://localhost:11434/v1 --model qwen2.5-coder --use');
      process.exit(1);
    }
    try {
      const r = await setProviderKey(providerKey, apiKey, { model, baseUrl, activate });
      console.log('');
      console.log(`✅ Saved ${CLI_PROVIDER_DEFAULTS[providerKey].label} provider to ${r.cfgPath}`);
      console.log(`   endpoint: ${r.baseUrl}`);
      console.log(`   model:    ${r.model}`);
      console.log(`   active:   ${r.activated ? 'yes (default — all roles inherit it)' : 'no (use --use to activate)'}`);
      console.log('');
      console.log(r.activated
        ? '   Try: sinter --prompt "a glsl aurora shader" --max-iterations 1 -o output/test'
        : `   Activate with: sinter provider set-key ${providerKey} ${keyRequired ? '<KEY> ' : ''}--use`);
      console.log('');
      process.exit(0);
    } catch (e) {
      console.error(`❌ ${e.message}`);
      process.exit(1);
    }
  }
  console.error(`Unknown provider subcommand: ${subCmd}`);
  console.error('Usage: sinter provider <help|list|status|set-key|provision-glm-coding-plan>');
  process.exit(1);
}
