import express from 'express';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';
import { loadConfig, loadProjectConfig, getEffectiveConfig, updateConfig } from '../dist/config/ConfigLoader.js';
import { DEFAULT_HAUTE_ATELIER_SYSTEM, buildHauteAtelierWrapperStyleBlock, normalizeHauteAtelierPolarityPref, normalizeHauteAtelierSystem, } from '../dist/config/HauteAtelierThemes.js';
import { P5_SENSOR_POLICY_SCRIPT, escapeHtml, escapeScript, parseOrganismPreview, parseStrudelPreview, readThemeFromConfigPath, renderOrganismPreview, renderStrudelPreviewHtml, renderUnavailablePreviewHtml, renderP5PreviewHtml, } from './previewTemplates.js';
import { collectProgressData, progressDashboardHtml } from './progressPage.js';
import { Gallery } from '../dist/gallery/Gallery.js';
import { assertSafeSegment, normalizePath } from '../dist/utils/normalizePath.js';
import { eventBus } from '../dist/core/EventBus.js';
import { TuiBridgeService } from '../dist/tui-bridge/TuiBridgeService.js';
import { VENDOR_ASSETS, isVendorAssetPath, readVendorAssetBytes, readVendorSourceFile, vendorAssetContentType, vendorSourceContentType } from '../dist/utils/vendorAssets.js';
import { applyBridgeProviderEnv, resolveBridgeProviderConfig, summarizeBridgeRuntime } from '../dist/tui-bridge/BridgeLauncherConfig.js';
import { LLMClient } from '../dist/llm/LLMClient.js';
import { logSecurityEvent } from '../dist/security/SecurityLogger.js';
import { collectRepositoryOpportunityEvidence, scanGreenSystemOpportunities } from '../dist/improvement/OpportunityScanner.js';
import { createArchiveStore } from './archiveStore.js';
import { buildGuiBridgeInput } from './bridgeInput.js';
import { prepareComposition } from '../dist/composition/CompositionGraph.js';
import { PreviewStore, normaliseSession } from './previewStore.js';
import { bootstrapProductionDreamRuntime, bootstrapProductionLiminalRuntime } from '../dist/runtime-core/ProductionLiminalRuntime.js';
import { resolveDreamQueuePath } from '../dist/dreaming/dreamQueuePath.js';
import { resolveDreamSeenPath } from '../dist/dreaming/DreamOpening.js';
import { sanitizeClientErrorMessage as sanitizeClientError, isCrossSiteWriteRequest as isCrossSiteWrite, isPrivateStudioPath, constantTimeTokensMatch as tokensMatch, } from '../dist/security/StudioSessionGuard.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cwd = process.cwd();
const homeDir = process.env.HOME || '';
const tempDir = os.tmpdir();
const DEFAULTS = { loop: { maxIterations: 20, timeoutMinutes: 30 }, creative: { minQualityScore: 0.7 }, galleryPath: 'gallery', };
const STORED_SECRET_SENTINEL = '(stored)';
function resolveWithExistingAncestor(target) {
  const missing = [];
  let cursor = path.resolve(target);
  while (cursor.length > 0) {
    try {
      const real = fs.realpathSync(cursor);
      return missing.length > 0 ? path.join(real, ...missing.reverse()) : real;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) return path.resolve(target);
      missing.push(path.basename(cursor));
      cursor = parent;
    }
  }
  return path.resolve(target);
}
function validateGalleryPath(galleryPath) {
  if (!galleryPath || typeof galleryPath !== 'string') { throw new Error('Invalid gallery path'); }
  if (galleryPath.includes('..')) { throw new Error('Invalid gallery path'); }
  const resolved = path.resolve(cwd, galleryPath);
  const canonical = resolveWithExistingAncestor(resolved);
  const allowedRoots = [cwd, homeDir, tempDir] .filter(Boolean) .map((root) => resolveWithExistingAncestor(root));
  const insideAllowedRoot = allowedRoots.some((root) => { const relative = path.relative(root, canonical); return relative === '' || (relative && !relative.startsWith('..') && !path.isAbsolute(relative)); });
  if (path.isAbsolute(galleryPath)) {
    if (!insideAllowedRoot) { throw new Error('Invalid gallery path'); }
  } else {
    const relative = path.relative(resolveWithExistingAncestor(cwd), canonical);
    if (relative.startsWith('..') || path.isAbsolute(relative)) { throw new Error('Invalid gallery path'); }
  }
  return canonical;
}
function validateGalleryProjectName(resolvedGalleryDir, rawName) {
  if (typeof rawName !== 'string') { throw new Error('Invalid project path'); }
  const trimmed = rawName.trim();
  if (!trimmed || trimmed === '.' || trimmed.includes('\0') || trimmed.includes('\\')) { throw new Error('Invalid project path'); }
  assertSafeSegment(trimmed, 'Project name');
  normalizePath(resolvedGalleryDir, trimmed);
  return trimmed;
}
function normalizedBpm(value, fallback = 120) {
  const bpm = Number(value);
  return Number.isFinite(bpm) && bpm > 0 ? bpm : fallback;
}
function safeTraitLabel(value, fallback) {
  const label = typeof value === 'string' ? value.trim() : '';
  return (label || fallback).replace(/[^\w -]/g, '').slice(0, 60) || fallback;
}
function withBpmLine(musicCode, bpm) {
  const cps = bpm / 60;
  const line = `setcps(${cps})`;
  const code = typeof musicCode === 'string' && musicCode.trim() ? musicCode.trim() : 'n("c4").sound("sine")';
  return /\bsetcps\s*\([^)]*\)/.test(code)
    ? code.replace(/\bsetcps\s*\([^)]*\)/, line)
    : `${line}\n${code}`;
}
function withPaletteComment(visualCode, palette) {
  const code = typeof visualCode === 'string' && visualCode.trim() ? visualCode.trim() : 'osc(0.2).out();';
  const comment = `// palette: ${palette}`;
  return /^\/\/ palette: .*$/m.test(code)
    ? code.replace(/^\/\/ palette: .*$/m, comment)
    : `${comment}\n${code}`;
}
function deterministicMusicCode(promptLabel) {
  return [
    `// deterministic organism: ${promptLabel}`,
    'stack(',
    '  s("bd ~ hh ~").gain(0.75),',
    '  note("c4 e4 g4 b4").sound("sine").slow(2).gain(0.45)',
    ').room(0.25)',
  ].join('\n');
}
function deterministicVisualCode(bpm) {
  const rate = Math.max(0.05, bpm / 600);
  return [
    `osc(${rate}, 0.08, 0.8)`,
    '  .kaleid(4)',
    '  .color(0.9, 0.45, 0.2)',
    '  .rotate(0.1)',
    '  .modulate(noise(2.5), 0.08)',
    '  .blend(shape(4, 0.35).luma(0.2), 0.25)',
    '  .out(o0);',
  ].join('\n');
}
function buildDeterministicOrganism(prompt, traits = {}, seed = {}) {
  const bpm = normalizedBpm(traits.bpm);
  const palette = safeTraitLabel(traits.palette, 'default');
  const seedMusic = seed.musicCode || '';
  const seedVisual = seed.visualCode || '';
  const promptLabel = safeTraitLabel(prompt, 'ambient');
  const baseMusic = seedMusic || deterministicMusicCode(promptLabel);
  const baseVisual = seedVisual || deterministicVisualCode(bpm);
  return { type: 'organism', musicCode: withBpmLine(baseMusic, bpm), visualCode: withPaletteComment(baseVisual, palette), };
}
const previewStore = new PreviewStore();
let productionRuntimePromise;
let productionDreamRuntimePromise;
function productionRuntime() {
  if (!productionRuntimePromise) {
    const p = bootstrapProductionLiminalRuntime();
    productionRuntimePromise = p;
    p.catch(() => { if (productionRuntimePromise === p) productionRuntimePromise = undefined; });
  }
  return productionRuntimePromise;
}
function productionDreamRuntime() {
  if (!productionDreamRuntimePromise) {
    const p = bootstrapProductionDreamRuntime();
    productionDreamRuntimePromise = p;
    p.catch(() => { if (productionDreamRuntimePromise === p) productionDreamRuntimePromise = undefined; });
  }
  return productionDreamRuntimePromise;
}
function resetProductionRuntimes() {
  productionRuntimePromise = undefined;
  productionDreamRuntimePromise = undefined;
}
const productionCommands = {
  submitCreate: (...args) => productionRuntime().then(runtime => runtime.port.submitCreate(...args)),
  propose: (...args) => productionRuntime().then(runtime => runtime.port.propose(...args)),
  projection: (...args) => productionRuntime().then(runtime => runtime.port.projection(...args)),
  verifiedCreate: (...args) => productionRuntime().then(runtime => runtime.port.verifiedCreate(...args)),
  verifiedArtifact: (...args) => productionRuntime().then(runtime => runtime.port.verifiedArtifact(...args)),
};
const productionDreamCommands = { run: (...args) => productionDreamRuntime().then(runtime => { if (!runtime.dream) throw new Error('DREAM_PRODUCT_RUNTIME_NOT_CONFIGURED'); return runtime.dream.run(...args); }), };
const productionDreamTransferCommands = {
  run: (...args) => productionDreamRuntime().then(runtime => { if (!runtime.dreamTransfer) throw new Error('DREAM_TRANSFER_RUNTIME_NOT_CONFIGURED'); return runtime.dreamTransfer.run(...args); }),
};
const productionDreamActivationCommands = {
  run: (...args) => productionDreamRuntime().then(runtime => { if (!runtime.dreamActivation) throw new Error('DREAM_ACTIVATION_RUNTIME_NOT_CONFIGURED'); return runtime.dreamActivation.run(...args); }),
};
const productionCompoundCreateCommands = {
  run: (...args) => productionDreamRuntime().then(runtime => { if (!runtime.compoundCreate) throw new Error('COMPOUND_CREATE_RUNTIME_NOT_CONFIGURED'); return runtime.compoundCreate.run(...args); }),
};
const tuiBridge = new TuiBridgeService({
  ownerReactionPath: process.env.SINTER_ORGANISM_STATE_PATH || path.join(homeDir || '.', '.sinter', 'organism', 'owner-reactions.json'),
  productCommands: productionCommands,
  productCreateCommand: (...args) => productionRuntime().then(runtime => runtime.createCommand(...args)),
  dreamCommands: productionDreamCommands,
  dreamTransferCommands: productionDreamTransferCommands,
  dreamActivationCommands: productionDreamActivationCommands,
  compoundCreateCommands: productionCompoundCreateCommands,
});
const STUDIO_HSTS_HEADER = 'max-age=31536000; includeSubDomains';
const EMBED_ORIGINS_ENV = 'SINTER_EMBED_ORIGINS';
let embedOriginsCache = { raw: null, origins: [] };
function parseEmbedOrigins(value) {
  const origins = String(value || '') .split(',') .map((part) => part.trim()) .filter(Boolean)
    .map((origin) => {
      try {
        const url = new URL(origin);
        const bare = Boolean(url.protocol && url.host) && url.pathname === '/' && !url.search && !url.hash;
        return bare && url.origin !== 'null' ? url.origin : null;
      } catch { return null; }
    })
    .filter(Boolean);
  return [...new Set(origins)];
}
function embedOrigins() {
  const raw = process.env[EMBED_ORIGINS_ENV];
  if (embedOriginsCache.raw !== raw) { embedOriginsCache = { raw, origins: parseEmbedOrigins(raw) }; }
  return embedOriginsCache.origins;
}
function requestIsHttps(res) {
  const req = res.req;
  if (req?.socket?.encrypted) return true;
  const forwarded = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
  return forwarded === 'https';
}
function setStudioCommonSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (requestIsHttps(res)) res.setHeader('Strict-Transport-Security', STUDIO_HSTS_HEADER);
  const origins = embedOrigins();
  if (origins.length) {
    res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${origins.join(' ')}`);
  } else { res.setHeader('X-Frame-Options', 'SAMEORIGIN'); }
}
function setPreviewSecurityHeaders(res, options = {}) {
  const organism = options.profile === 'organism';
  setStudioCommonSecurityHeaders(res);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', [
    "default-src 'none'",
    "upgrade-insecure-requests",
    organism ? "script-src 'unsafe-inline' 'unsafe-eval' 'self'" : "script-src 'unsafe-inline' 'self'",
    "style-src 'unsafe-inline'",
    "img-src * data: blob:",
    "media-src * data: blob:",
    "connect-src 'none'",
    "font-src 'none'",
    "frame-src 'none'",
    "sandbox allow-scripts",
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; '));
}
function resolveGuiBridgeProvider() {
  const providerConfig = resolveBridgeProviderConfig();
  applyBridgeProviderEnv(process.env, providerConfig);
  return providerConfig;
}
function createGuiBridgeLLM() {
  resolveGuiBridgeProvider();
  return new LLMClient({ role: 'generator', temperature: 0.7, maxTokens: 4096, });
}
function unwrapConfigResult(result) { return result && typeof result.match === 'function' ? result.match((config) => config, () => null) : result; }
function sanitizeRoles(roles = {}) {
  return Object.fromEntries(Object.entries(roles).map(([role, cfg]) => [role, { provider: cfg?.provider, baseUrl: cfg?.baseUrl, model: cfg?.model, apiKeyStored: Boolean(cfg?.apiKey), }]));
}
function sanitizeProviders(providers = {}) {
  return Object.fromEntries(Object.entries(providers).map(([provider, cfg]) => [provider, { baseUrl: cfg?.baseUrl, model: cfg?.model, apiKeyStored: Boolean(cfg?.apiKey), }]));
}
function sanitizeConfigForClient(config) {
  if (!config) return null;
  return {
    defaultProvider: config.defaultProvider,
    providers: sanitizeProviders(config.providers || {}),
    roles: sanitizeRoles(config.roles || {}),
    loop: config.loop,
    creative: config.creative,
    galleryPath: config.galleryPath,
    theme: config.theme,
  };
}
function mergeProviderConfigs(existing = {}, incoming = {}) {
  const merged = { ...existing };
  for (const [name, cfg] of Object.entries(incoming)) {
    const previous = existing[name] || {};
    merged[name] = { ...previous, ...cfg, apiKey: resolveSecretValue(cfg?.apiKey, previous.apiKey, cfg, previous), };
  }
  return merged;
}
function mergeRoleConfigs(existing = {}, incoming = {}) {
  const merged = { ...existing };
  for (const [role, cfg] of Object.entries(incoming)) {
    const previous = existing[role] || {};
    merged[role] = { ...previous, ...cfg, apiKey: resolveSecretValue(cfg?.apiKey, previous.apiKey, cfg, previous), };
  }
  return merged;
}
function resolveSecretValue(incoming, existing, incomingConfig = {}, existingConfig = {}) {
  if (incoming === STORED_SECRET_SENTINEL || incoming === undefined) { return isSameSecretTarget(incomingConfig, existingConfig) ? existing : undefined; }
  if (typeof incoming === 'string' && incoming.trim() === '') return undefined;
  return incoming;
}
function isSameSecretTarget(incoming = {}, existing = {}) {
  const provider = (cfg) => cfg.provider || undefined;
  const effectiveProvider = incoming.provider !== undefined ? provider(incoming) : provider(existing);
  if (effectiveProvider !== provider(existing)) return false;
  const effectiveBaseUrl = incoming.baseUrl !== undefined ? incoming.baseUrl : existing.baseUrl;
  return endpointOrigin(effectiveBaseUrl) === endpointOrigin(existing.baseUrl);
}
function endpointOrigin(baseUrl) {
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') return undefined;
  try {
    return new URL(baseUrl.trim()).origin;
  } catch {
    return `invalid:${baseUrl.trim()}`;
  }
}
const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '::1'];
const WILDCARD_HOSTNAMES = new Set(['0.0.0.0', '::']);
function studioAllowedHosts(extra = []) {
  const bindHost = (process.env.SINTER_GUI_HOST ?? process.env.LIMINAL_GUI_HOST ?? '').trim().toLowerCase();
  if (WILDCARD_HOSTNAMES.has(bindHost)) return null;
  const names = [...LOOPBACK_HOSTNAMES, ...extra];
  if (bindHost) names.push(bindHost);
  return new Set(names.map((name) => name.toLowerCase().replace(/^\[|\]$/g, '')));
}
function hostnameOf(hostHeader) {
  if (typeof hostHeader !== 'string' || hostHeader === '') return null;
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch { return ''; }
}
const STUDIO_SESSION_COOKIE = 'sinter_studio_session';
function readCookie(header, name) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}
function validateSSEOrigin(req, res, next) {
  const origin = req.headers.origin;
  if (!origin) return next();
  try {
    const url = new URL(origin);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') { return next(); }
    if (embedOrigins().includes(origin.toLowerCase())) { return next(); }
  } catch { /* invalid URL, deny */ }
  res.status(403).json({ error: 'Forbidden origin' });
}
export function createApp(configPath, port = 5174, options = {}) {
  const app = express();
  const commandBridge = options.commandBridge ?? tuiBridge;
  app.disable('x-powered-by');
  app.use((_req, res, next) => { setStudioCommonSecurityHeaders(res); next(); });
  app.use(express.json({ limit: '1mb' }));
  if (process.env.TRUST_PROXY === 'true') { app.set('trust proxy', 1); }
  const allowedHosts = studioAllowedHosts(options.allowedHosts);
  if (allowedHosts) {
    app.use((req, res, next) => {
      const hostname = hostnameOf(req.headers.host);
      if (hostname === null || allowedHosts.has(hostname)) return next();
      res.status(403).json({ error: 'Forbidden host' });
    });
  }
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    if (isCrossSiteWrite(req.headers, allowedHosts)) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }
    next();
  });
  app.use((req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.path.startsWith('/vendor/')) return next();
    // Corresponding source for the copyleft bundles (Legal C3).
    const sourceType = vendorSourceContentType(req.path);
    if (sourceType) {
      readVendorSourceFile(req.path).then(
        (bytes) => res.setHeader('Content-Type', sourceType).send(bytes),
        () => res.status(404).type('text/plain').send('Not found'),
      );
      return;
    }
    if (!isVendorAssetPath(req.path)) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    readVendorAssetBytes(req.path).then(
      (bytes) => {
        const mime = vendorAssetContentType(req.path);
        const contentType = /\.(?:m?js)$/i.test(req.path) ? 'text/javascript; charset=utf-8' : mime;
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Type', contentType);
        res.send(bytes);
      },
      () => res.status(404).type('text/plain').send('Not found'),
    );
  });
  const rateLimitMap = new Map();
  const RATE_LIMIT_WINDOW_MS = 60_000;
  const RATE_LIMIT_MAX = 30;
  setInterval(() => { const now = Date.now(); for (const [ip, entry] of rateLimitMap) { if (now >= entry.resetAt) rateLimitMap.delete(ip); } }, 60_000).unref();
  app.use((req, _res, next) => {
    if (req.method !== 'POST') return next();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = rateLimitMap.get(ip);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
      rateLimitMap.set(ip, entry);
    }
    entry.count++;
    if (entry.count > RATE_LIMIT_MAX) {
      _res.status(429).json({ error: 'Rate limited' });
      return;
    }
    next();
  });
  const guiToken = process.env.SINTER_GUI_TOKEN ?? process.env.LIMINAL_GUI_TOKEN;
  if (guiToken) {
    const sessionValue = crypto.createHmac('sha256', guiToken).update('sinter-studio-session-v1').digest('hex');
    app.use((req, res, next) => {
      const readOnly = req.method === 'GET' || req.method === 'HEAD';
      if (readOnly && !isPrivateStudioPath(req.path)) return next();
      const authHeader = req.headers['authorization'];
      const bearerToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
      const bearerOk = bearerToken !== null && tokensMatch(bearerToken, guiToken);
      const cookie = readCookie(req.headers.cookie, STUDIO_SESSION_COOKIE);
      const cookieOk = readOnly && cookie !== null && tokensMatch(cookie, sessionValue);
      if (!bearerOk && !cookieOk) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      next();
    });
    app.post('/api/auth/session', (req, res) => {
      const secure = req.secure ? '; Secure' : '';
      res.setHeader(
        'Set-Cookie',
        `${STUDIO_SESSION_COOKIE}=${sessionValue}; HttpOnly; SameSite=Strict; Path=/${secure}`,
      );
      res.json({ ok: true });
    });
  }
  const getConfigPath = () =>
    configPath || process.env.SINTER_CONFIG_PATH || process.env.LIMINAL_CONFIG_PATH || process.env.ATELIER_CONFIG_PATH
      || path.join(os.homedir(), '.sinter', 'config.json');
  const backendOrigin = `http://localhost:${port}`;
  app.post('/api/tui/session', (_req, res) => {
    try {
      const providerConfig = resolveGuiBridgeProvider();
      const status = tuiBridge.createSession({ provider: providerConfig.provider, model: providerConfig.model, ...summarizeBridgeRuntime(process.env), });
      res.status(200).json(status);
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/tui/session/:id/status', (req, res) => {
    try {
      res.status(200).json(tuiBridge.getStatus(req.params.id));
    } catch (err) { res.status(404).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/tui/session/:id/input', async (req, res) => {
    try {
      const result = await tuiBridge.submitInput(req.params.id, buildGuiBridgeInput(req.body), createGuiBridgeLLM());
      res.status(200).json(result);
    } catch (err) { res.status(400).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/tui/session/:id/actions/:actionId/confirm', async (req, res) => {
    try {
      await tuiBridge.confirmAction(req.params.id, req.params.actionId, createGuiBridgeLLM());
      res.status(200).json({ ok: true });
    } catch (err) { res.status(400).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/tui/session/:id/actions/:actionId/cancel', (req, res) => {
    try {
      tuiBridge.cancelAction(req.params.id, req.params.actionId);
      res.status(200).json({ ok: true });
    } catch (err) { res.status(400).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/tui/session/:id/cancel', (req, res) => {
    try {
      tuiBridge.cancelRun(req.params.id);
      res.status(200).json({ ok: true });
    } catch (err) { res.status(400).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/tui/session/:id/events', validateSSEOrigin, (req, res) => {
    try {
      const sessionId = req.params.id;
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      setStudioCommonSecurityHeaders(res);
      res.flushHeaders();
      res.write(': connected\n\n');
      const lastEventId = Number(req.headers['last-event-id'] || 0) || 0;
      const replay = tuiBridge.getEventReplay();
      for (const stored of replay.replayAfter(sessionId, lastEventId)) {
        res.write(`id: ${stored.id}\n`);
        res.write(`data: ${JSON.stringify(stored.event)}\n\n`);
      }
      const unsubscribe = replay.subscribeStored(sessionId, (stored) => {
        res.write(`id: ${stored.id}\n`);
        res.write(`data: ${JSON.stringify(stored.event)}\n\n`);
      });
      const heartbeat = setInterval(() => { res.write(': ping\n\n'); }, 15000);
      const cleanup = () => { clearInterval(heartbeat); unsubscribe(); };
      req.on('close', cleanup);
      req.on('error', cleanup);
      res.on('error', cleanup);
    } catch (err) { res.status(400).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/config', async (_req, res) => {
    try {
      const cfgPath = getConfigPath();
      const userConfig = unwrapConfigResult(await loadConfig(cfgPath));
      const projectConfig = unwrapConfigResult(await loadProjectConfig(process.cwd()));
      const effective = await getEffectiveConfig(cfgPath, process.cwd());
      const loop = {
        maxIterations: userConfig?.loop?.maxIterations ?? projectConfig?.loop?.maxIterations ?? DEFAULTS.loop.maxIterations,
        timeoutMinutes: userConfig?.loop?.timeoutMinutes ?? projectConfig?.loop?.timeoutMinutes ?? DEFAULTS.loop.timeoutMinutes,
      };
      const creative = { minQualityScore: userConfig?.creative?.minQualityScore ?? projectConfig?.creative?.minQualityScore ?? DEFAULTS.creative.minQualityScore, };
      const galleryPath = userConfig?.galleryPath ?? DEFAULTS.galleryPath;
      const theme = {
        system: normalizeHauteAtelierSystem(userConfig?.theme?.system) || DEFAULT_HAUTE_ATELIER_SYSTEM,
        polarity: normalizeHauteAtelierPolarityPref(userConfig?.theme?.polarity) || 'auto',
      };
      res.json({
        effective: { provider: effective.provider, baseUrl: effective.baseUrl ?? '', model: effective.model, apiKeyStored: Boolean(effective.apiKey), },
        loop,
        creative,
        galleryPath,
        theme,
        roles: sanitizeRoles(userConfig?.roles || {}),
        userConfig: sanitizeConfigForClient(userConfig),
      });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/improve/scan', (_req, res) => {
    try {
      const evidence = collectRepositoryOpportunityEvidence(process.cwd());
      res.status(200).json(scanGreenSystemOpportunities(evidence));
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/gallery', async (_req, res) => {
    try {
      const cfgPath = getConfigPath();
      const userConfigResult = await loadConfig(cfgPath);
      const userConfig = userConfigResult.match(c => c, () => null);
      const galleryPath = userConfig?.galleryPath ?? DEFAULTS.galleryPath;
      let resolvedPath;
      try { resolvedPath = validateGalleryPath(galleryPath); } catch { return res.status(400).json({ error: 'Invalid gallery path' }); }
      const gallery = new Gallery(resolvedPath);
      const projects = await gallery.listProjectDirs();
      res.json({ projects });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/gallery/:project', async (req, res) => {
    try {
      const cfgPath = getConfigPath();
      const userConfigResult = await loadConfig(cfgPath);
      const userConfig = userConfigResult.match(c => c, () => null);
      const galleryPath = userConfig?.galleryPath ?? DEFAULTS.galleryPath;
      let resolvedPath;
      try { resolvedPath = validateGalleryPath(galleryPath); } catch { return res.status(400).json({ error: 'Invalid gallery path' }); }
      const gallery = new Gallery(resolvedPath);
      let projectDirName;
      try {
        projectDirName = validateGalleryProjectName(resolvedPath, decodeURIComponent(req.params.project || ''));
      } catch { return res.status(400).json({ error: 'Invalid project path' }); }
      const iterations = await gallery.loadHistoryFromDir(projectDirName);
      res.json({ iterations });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/gallery/:project/render', async (req, res) => {
    try {
      const cfgPath = getConfigPath();
      const userConfigResult = await loadConfig(cfgPath);
      const userConfig = userConfigResult.match(c => c, () => null);
      const galleryPath = userConfig?.galleryPath ?? DEFAULTS.galleryPath;
      let resolvedPath;
      try { resolvedPath = validateGalleryPath(galleryPath); } catch { return res.status(400).json({ error: 'Invalid gallery path' }); }
      const gallery = new Gallery(resolvedPath);
      let projectDirName;
      try {
        projectDirName = validateGalleryProjectName(resolvedPath, decodeURIComponent(req.params.project || ''));
      } catch { return res.status(400).json({ error: 'Invalid project path' }); }
      const iterations = await gallery.loadHistoryFromDir(projectDirName);
      const last = iterations[iterations.length - 1];
      if (!last?.code) return res.status(404).json({ error: 'No renderable iteration' });
      const { HTMLWrapper } = await import('../dist/utils/htmlWrapper.js');
      const html = HTMLWrapper.wrap(last.code, { domain: undefined });
      setStageRenderHeaders(res);
      res.send(stageWrap(html));
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  async function resolveGallery() {
    const cfgPath = getConfigPath();
    const userConfigResult = await loadConfig(cfgPath);
    const userConfig = userConfigResult.match(c => c, () => null);
    const galleryPath = validateGalleryPath(userConfig?.galleryPath ?? DEFAULTS.galleryPath);
    return { gallery: new Gallery(galleryPath), galleryPath };
  }
  async function dreamOpeningSource() {
    const [{ SinterFS }, { ArchiveEntriesFSAdapter }, { resolveSinterProjectRoot }, opening] = await Promise.all([import('../dist/fs/index.js'), import('../dist/fs/adapters/ArchiveEntries.js'), import('../dist/fs/projectRoot.js'), import('../dist/dreaming/DreamOpening.js'),]);
    let entries = [];
    const sinterFs = SinterFS.open(resolveSinterProjectRoot());
    try {
      entries = new ArchiveEntriesFSAdapter(sinterFs).readAllArchiveEntries();
    } catch (err) { console.warn('[dream-opening] archive unreadable:', err?.message || String(err)); } finally {
      try { sinterFs.close(); } catch { /* already closed */ }
    }
    const queue = opening.readDreamQueueTasksReadOnly(resolveDreamQueuePath());
    return { opening, entries, tasks: queue.tasks, corrupt: queue.corrupt };
  }
  function dreamOpeningError(res, err) { return res.status(500).json({ error: sanitizeClientError(err) }); }
  app.get('/api/dream/opening', async (_req, res) => {
    try {
      const src = await dreamOpeningSource();
      const selection = src.opening.selectDreamOpening({ entries: src.entries, tasks: src.tasks, queueCorrupt: src.corrupt }, Object.keys(src.opening.readDreamSeen(resolveDreamSeenPath()).seen),);
      res.json(selection);
    } catch (err) { dreamOpeningError(res, err); }
  });
  app.get('/api/dream/opening/render', async (req, res) => {
    try {
      const outputId = String(req.query.outputId || '');
      if (!/^dream:[0-9a-f]{64}$/.test(outputId)) return res.status(400).json({ error: 'Invalid output id' });
      const src = await dreamOpeningSource();
      const candidate = src.opening.findDreamOpeningCandidate({ entries: src.entries, tasks: src.tasks, queueCorrupt: src.corrupt }, outputId,);
      if (!candidate) return res.status(404).json({ error: 'No such DREAM output' });
      const { HTMLWrapper } = await import('../dist/utils/htmlWrapper.js');
      const html = HTMLWrapper.wrap(candidate.code, { domain: candidate.domain });
      setStageRenderHeaders(res);
      res.send(stageWrap(html));
    } catch (err) { dreamOpeningError(res, err); }
  });
  app.post('/api/dream/opening/seen', async (req, res) => {
    try {
      const outputId = typeof req.body?.outputId === 'string' ? req.body.outputId : '';
      if (!/^dream:[0-9a-f]{64}$/.test(outputId)) return res.status(400).json({ error: 'Invalid output id' });
      const src = await dreamOpeningSource();
      const candidate = src.opening.findDreamOpeningCandidate({ entries: src.entries, tasks: src.tasks, queueCorrupt: src.corrupt }, outputId,);
      if (!candidate) return res.status(404).json({ error: 'No such DREAM output' });
      src.opening.markDreamSeen(resolveDreamSeenPath(), candidate.artifactDigest);
      res.json({ ok: true, outputId });
    } catch (err) { dreamOpeningError(res, err); }
  });
  app.post('/api/dream/opening/take', async (req, res) => {
    try {
      const outputId = typeof req.body?.outputId === 'string' ? req.body.outputId : '';
      if (!/^dream:[0-9a-f]{64}$/.test(outputId)) return res.status(400).json({ error: 'Invalid output id' });
      const src = await dreamOpeningSource();
      const candidate = src.opening.findDreamOpeningCandidate({ entries: src.entries, tasks: src.tasks, queueCorrupt: src.corrupt }, outputId,);
      if (!candidate) return res.status(404).json({ error: 'No such DREAM output' });
      const { gallery } = await resolveGallery();
      const project = await createDreamTake(gallery, candidate);
      res.json({ project, outputId, artifactDigest: candidate.artifactDigest, runId: candidate.runId, domain: candidate.domain });
    } catch (err) { dreamOpeningError(res, err); }
  });
  function takeProjectName(digest) {
    return `dream-take-${digest.slice(0, 12)}`;
  }
  async function createDreamTake(gallery, candidate) {
    const project = takeProjectName(candidate.artifactDigest);
    const existing = await gallery.loadHistory(project);
    if (existing.length > 0) return project;
    await saveTakeVersion(gallery, project, 1, candidate.domain, candidate.code, {
      title: `DREAM take ${candidate.artifactDigest.slice(0, 8)}`,
      layers: [`domain:${candidate.domain}`, `dream:${candidate.artifactDigest}`, `run:${candidate.runId}`],
    });
    await fs.promises.writeFile(path.join(gallery.getProjectPath(project), 'take.json'), JSON.stringify({
      kind: 'dream-take', version: 1, project,
      domain: candidate.domain,
      artifactDigest: candidate.artifactDigest,
      artifactDigestPrefix: candidate.artifactDigest.slice(0, 12),
      outputId: candidate.outputId,
      runId: candidate.runId,
      runCompletedAt: candidate.runCompletedAt,
      archiveEntryId: candidate.archiveEntryId,
      createdAt: new Date().toISOString(),
    }, null, 2));
    return project;
  }
  async function readTakeProvenance(galleryPath, project) {
    const dirs = (await new Gallery(galleryPath).listProjectDirs()).filter(d => d.replace(/^\d{4}-\d{2}-\d{2}--/, '') === project);
    for (const dir of dirs) {
      try {
        const parsed = JSON.parse(await fs.promises.readFile(path.join(galleryPath, dir, 'take.json'), 'utf-8'));
        if (parsed && parsed.kind === 'dream-take') return parsed;
      } catch { /* no sidecar in this dated dir */ }
    }
    return null;
  }
  async function saveTakeVersion(gallery, project, version, domain, code, meta = {}) {
    if (domain === 'p5') {
      await gallery.saveIteration(project, version, code);
      return;
    }
    const { HTMLWrapper } = await import('../dist/utils/htmlWrapper.js');
    const html = meta.contentType === 'html' ? code : HTMLWrapper.wrap(code, { domain });
    await gallery.saveComposition(project, version, html, {
      title: meta.title || `DREAM take`,
      layers: meta.layers || [`domain:${domain}`],
    });
  }
  function readTakeIteration(iteration) {
    if (iteration?.type === 'composition' && typeof iteration.code === 'string') {
      return {
        content: iteration.code,
        contentType: 'html',
        layers: Array.isArray(iteration.layers) ? iteration.layers.map(String) : [],
        title: typeof iteration.title === 'string' ? iteration.title : undefined,
      };
    }
    const payload = safeJsonParse(iteration.code);
    if (payload?.type === 'composition' && typeof payload.code === 'string') {
      return {
        content: payload.code,
        contentType: 'html',
        layers: Array.isArray(payload.layers) ? payload.layers.map(String) : [],
        title: typeof payload.title === 'string' ? payload.title : undefined,
      };
    }
    return { content: iteration.code, contentType: 'code', layers: [], title: undefined };
  }
  function takeDomain(layers) {
    const tag = (layers || []).find(l => typeof l === 'string' && l.startsWith('domain:'));
    return tag ? tag.slice('domain:'.length) : 'p5';
  }
  function safeJsonParse(text) {
    try { return JSON.parse(text); } catch { return null; }
  }
  function takeProvenance(project, layers) {
    const digestTag = (layers || []).find(l => typeof l === 'string' && l.startsWith('dream:'));
    const runTag = (layers || []).find(l => typeof l === 'string' && l.startsWith('run:'));
    return {
      kind: 'dream-take',
      artifactDigest: digestTag ? digestTag.slice('dream:'.length) : null,
      artifactDigestPrefix: project.slice('dream-take-'.length),
      runId: runTag ? runTag.slice('run:'.length) : null,
    };
  }
  const TAKE_PROJECT_RE = /^dream-take-[0-9a-f]{12}$/;
  app.get('/api/take/:project', async (req, res) => {
    try {
      const project = decodeURIComponent(req.params.project || '');
      if (!TAKE_PROJECT_RE.test(project)) return res.status(400).json({ error: 'Invalid take project' });
      const { gallery, galleryPath } = await resolveGallery();
      const history = await gallery.loadHistory(project);
      if (history.length === 0) return res.status(404).json({ error: 'No such take' });
      const last = readTakeIteration(history[history.length - 1]);
      const sidecar = await readTakeProvenance(galleryPath, project);
      res.json({
        project,
        version: history[history.length - 1].version,
        domain: sidecar?.domain ?? takeDomain(last.layers),
        contentType: last.contentType,
        code: last.content,
        iterations: history.map(it => ({ version: it.version, timestamp: it.timestamp })),
        provenance: sidecar ?? takeProvenance(project, last.layers),
      });
    } catch (err) { dreamOpeningError(res, err); }
  });
  app.post('/api/take/:project/preview', async (req, res) => {
    try {
      const project = decodeURIComponent(req.params.project || '');
      if (!TAKE_PROJECT_RE.test(project)) return res.status(400).json({ error: 'Invalid take project' });
      const { gallery, galleryPath } = await resolveGallery();
      const history = await gallery.loadHistory(project);
      if (history.length === 0) return res.status(404).json({ error: 'No such take' });
      const stored = readTakeIteration(history[history.length - 1]);
      const content = typeof req.body?.code === 'string' ? req.body.code : '';
      if (content.trim() === '') return res.status(400).json({ error: 'Code is required' });
      const { HTMLWrapper } = await import('../dist/utils/htmlWrapper.js');
      const html = stored.contentType === 'html'
        ? HTMLWrapper.wrap(content, { domain: undefined })
        : HTMLWrapper.wrap(content, { domain: takeDomain(stored.layers) });
      setStageRenderHeaders(res);
      res.send(stageWrap(html));
    } catch (err) { dreamOpeningError(res, err); }
  });
  app.post('/api/take/:project/version', async (req, res) => {
    try {
      const project = decodeURIComponent(req.params.project || '');
      if (!TAKE_PROJECT_RE.test(project)) return res.status(400).json({ error: 'Invalid take project' });
      const { gallery, galleryPath } = await resolveGallery();
      const history = await gallery.loadHistory(project);
      if (history.length === 0) return res.status(404).json({ error: 'No such take' });
      const last = history[history.length - 1];
      const stored = readTakeIteration(last);
      const content = typeof req.body?.code === 'string' ? req.body.code : '';
      if (content.trim() === '') return res.status(400).json({ error: 'Code is required' });
      const version = last.version + 1;
      await saveTakeVersion(gallery, project, version, takeDomain(stored.layers), content, { contentType: stored.contentType, title: stored.title, layers: stored.layers, });
      const saved = (await gallery.loadHistory(project)).find(it => it.version === version);
      if (!saved || readTakeIteration(saved).content !== content) { return res.status(500).json({ error: 'Save could not be verified', version: null }); }
      res.json({ ok: true, version, timestamp: saved.timestamp });
    } catch (err) { dreamOpeningError(res, err); }
  });
  const ARCHIVE_PATH = path.join(os.homedir(), '.sinter', 'archive', 'quality_archive.json');
  const archiveStore = createArchiveStore(ARCHIVE_PATH);
  const STAGE_STYLE = '<style>html,body{background:#05070b !important;margin:0;min-height:100vh;display:grid;place-items:center;}</style>';
  function stageWrap(html) {
    return html.includes('</head>') ? html.replace('</head>', `${STAGE_STYLE}</head>`) : STAGE_STYLE + html;
  }
  function setStageRenderHeaders(res) {
    setStudioCommonSecurityHeaders(res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; sandbox allow-scripts");
  }
  app.get('/api/progress/data', (_req, res) => { try { res.json(collectProgressData(archiveStore)); } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); } });
  app.get('/progress', (_req, res) => {
    try {
      setStudioCommonSecurityHeaders(res);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(progressDashboardHtml(collectProgressData(archiveStore), getConfigPath()));
    } catch (err) {
      res.status(500).send(`Progress dashboard failed: ${escapeHtml(sanitizeClientError(err))}`);
    }
  });
  app.get('/api/archive/tops', (req, res) => {
    try {
      const entries = archiveStore.readTops();
      const limit = Math.min(Number(req.query.limit) || 12, 50);
      const byScore = [...entries].sort((a, b) => b.qualityScore - a.qualityScore);
      const seen = new Set();
      const domainBests = byScore.filter((e) => !seen.has(e.domain) && seen.add(e.domain));
      const rest = byScore.filter((e) => !domainBests.includes(e));
      const tops = [...domainBests, ...rest].slice(0, limit).map((e) => ({ id: e.id, domain: e.domain, prompt: e.prompt, qualityScore: e.qualityScore, createdAt: e.createdAt, }));
      res.json({ tops });
    } catch (err) {
      if (err.code === 'ENOENT') return res.json({ tops: [] });
      res.status(500).json({ error: sanitizeClientError(err) });
    }
  });
  app.get('/api/archive/:id/render', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id || '');
      const entry = archiveStore.findById(id);
      if (!entry) return res.status(404).json({ error: 'Archive entry not found' });
      let html;
      if (entry.domain === 'ascii' || entry.domain === 'textgen') {
        const text = entry.output;
        const lines = text.split('\n');
        const longest = Math.max(1, ...lines.map((line) => line.length));
        const fontPx = Math.max(14, Math.min(34, Math.floor(Math.min((900 * 0.9) / (longest * 0.6), (600 * 0.9) / (lines.length * 1.25)))));
        const activeTheme = readThemeFromConfigPath(getConfigPath());
        html = `<!doctype html><html lang="en" data-sinter-theme="${activeTheme.system}" data-sinter-mode="${activeTheme.polarity}"><head><meta charset="utf-8">${buildHauteAtelierWrapperStyleBlock(activeTheme.system, activeTheme.polarity)}<style>html,body{margin:0;height:100%;background:var(--ha-bg);color:var(--ha-text);font:${fontPx}px var(--ha-font-mono);display:flex;align-items:center;justify-content:center}pre{padding:18px;white-space:pre;line-height:1.25}</style></head><body><pre>${escapeHtml(text)}</pre></body></html>`;
      } else if (entry.domain === 'kinetic') {
        const { KineticWrapper } = await import('../dist/generators/kinetic/KineticWrapper.js');
        setStageRenderHeaders(res);
        return res.send(KineticWrapper.wrap(entry.output));
      } else {
        const { HTMLWrapper } = await import('../dist/utils/htmlWrapper.js');
        const wrapperDomain = entry.domain === 'glsl' ? 'shader' : entry.domain;
        html = HTMLWrapper.wrap(entry.output, { domain: wrapperDomain });
      }
      setStageRenderHeaders(res);
      res.send(stageWrap(html));
    } catch (err) {
      if (err.code === 'ENOENT') return res.status(404).json({ error: 'Archive not found' });
      res.status(500).json({ error: sanitizeClientError(err) });
    }
  });
  app.post('/api/config', async (req, res) => {
    try {
      const cfgPath = getConfigPath();
      const body = req.body || {};
      const existing = unwrapConfigResult(await loadConfig(cfgPath));
      const providers = mergeProviderConfigs(existing?.providers || {}, body.providers || {});
      const roles = mergeRoleConfigs(existing?.roles || {}, body.roles || {});
      let themeUpdate;
      if (body.theme !== undefined) {
        if (!body.theme || typeof body.theme !== 'object' || Array.isArray(body.theme)) { return res.status(400).json({ error: 'Invalid theme configuration: expected object' }); }
        const rawSystem = body.theme.system;
        const rawPolarity = body.theme.polarity;
        const nextSystem = rawSystem === undefined ? undefined : normalizeHauteAtelierSystem(rawSystem);
        const nextPolarity = rawPolarity === undefined ? undefined : normalizeHauteAtelierPolarityPref(rawPolarity);
        if (rawSystem !== undefined && !nextSystem) { return res.status(400).json({ error: 'Invalid theme system' }); }
        if (rawPolarity !== undefined && !nextPolarity) { return res.status(400).json({ error: 'Invalid theme polarity' }); }
        themeUpdate = { ...(nextSystem ? { system: nextSystem } : {}), ...(nextPolarity ? { polarity: nextPolarity } : {}), };
      }
      const update = {
        ...(body.defaultProvider !== undefined ? { defaultProvider: body.defaultProvider } : {}),
        providers,
        roles,
        ...(body.loop !== undefined ? { loop: body.loop } : {}),
        ...(body.creative !== undefined ? { creative: body.creative } : {}),
        ...(body.galleryPath !== undefined ? { galleryPath: body.galleryPath } : {}),
        ...(themeUpdate !== undefined ? { theme: themeUpdate } : {}),
      };
      const result = await updateConfig(update, cfgPath);
      if (result.isErr()) return res.status(400).json({ error: sanitizeClientError(result.error) });
      resetProductionRuntimes();
      res.json({ ok: true });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/preview/run', (req, res) => {
    try {
      const code = typeof req.body?.code === 'string' ? req.body.code : '';
      const version = Number.isInteger(req.body?.version) && req.body.version > 0 ? req.body.version : 1;
      const session = normaliseSession(req.body?.session ?? req.get('x-sinter-session'));
      if (!previewStore.set(session, version, code)) return res.status(413).json({ error: 'preview code exceeds the preview budget' });
      const url = `${backendOrigin}/preview?version=${version}${session ? `&session=${encodeURIComponent(session)}` : ''}`;
      res.status(200).json({ url });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/preview', (req, res) => {
    const version = Math.max(1, parseInt(String(req.query.version), 10) || 1);
    const code = previewStore.get(normaliseSession(req.query.session), version);
    if (typeof code !== 'string') {
      const activeTheme = readThemeFromConfigPath(getConfigPath());
      const html = renderUnavailablePreviewHtml(activeTheme);
      setPreviewSecurityHeaders(res);
      res.status(404).send(html);
      return;
    }
    const activeTheme = readThemeFromConfigPath(getConfigPath());
    const organismPreview = parseOrganismPreview(code);
    if (organismPreview) {
      setPreviewSecurityHeaders(res, { profile: 'organism' });
      res.send(renderOrganismPreview(organismPreview, version, activeTheme));
      return;
    }
    const strudelPreview = parseStrudelPreview(code);
    if (strudelPreview) {
      setPreviewSecurityHeaders(res);
      res.send(renderStrudelPreviewHtml(strudelPreview.musicCode, version, activeTheme));
      return;
    }
    const html = renderP5PreviewHtml(code, version, activeTheme);
    setPreviewSecurityHeaders(res);
    res.send(html);
  });
  const COMPOSE_DOMAINS = new Set(['p5', 'three', 'shader', 'tone', 'music', 'strudel', 'hydra', 'svg', 'html', 'dataviz', 'kinetic', 'ascii', 'textgen', 'nbe', 'freeform', 'custom']);
  const COMPOSE_BLEND_MODES = new Set(['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'difference', 'exclusion']);
  app.post('/api/liminal/create', async (req, res) => {
    const input = req.body?.input;
    if (!input || typeof input !== 'object' || Array.isArray(input)) { return res.status(400).json({ error: 'input is required' }); }
    try {
      return res.status(200).json(await commandBridge.submitStudioCreate(input));
    } catch (error) { return res.status(409).json({ error: sanitizeClientError(error) }); }
  });
  app.post('/api/liminal/dream', async (req, res) => {
    const command = req.body?.command;
    if (!command || typeof command !== 'object' || Array.isArray(command)) { return res.status(400).json({ error: 'command is required' }); }
    try {
      return res.status(200).json(await commandBridge.submitDreamResearch(command));
    } catch (error) { return res.status(409).json({ error: sanitizeClientError(error) }); }
  });
  app.post('/api/liminal/dream/transfer', async (req, res) => {
    const command = req.body?.command;
    if (!command || typeof command !== 'object' || Array.isArray(command)) { return res.status(400).json({ error: 'command is required' }); }
    try {
      return res.status(200).json(await commandBridge.submitDreamTransfer(command));
    } catch (error) { return res.status(409).json({ error: sanitizeClientError(error) }); }
  });
  app.post('/api/liminal/dream/activate', async (req, res) => {
    const command = req.body?.command;
    if (!command || typeof command !== 'object' || Array.isArray(command)) { return res.status(400).json({ error: 'command is required' }); }
    try {
      return res.status(200).json(await commandBridge.submitDreamActivation(command));
    } catch (error) { return res.status(409).json({ error: sanitizeClientError(error) }); }
  });
  app.post('/api/liminal/compound-create', async (req, res) => {
    const command = req.body?.command;
    if (!command || typeof command !== 'object' || Array.isArray(command)) { return res.status(400).json({ error: 'command is required' }); }
    try {
      return res.status(200).json(await commandBridge.submitCompoundCreate(command));
    } catch (error) { return res.status(409).json({ error: sanitizeClientError(error) }); }
  });
  app.post('/api/compose', async (req, res) => {
    try {
      let graphSpec;
      if (req.body?.schema === 'sinter.composition-graph') {
        try {
          graphSpec = prepareComposition(req.body);
        } catch (error) { return res.status(400).json({ error: sanitizeClientError(error) }); }
      }
      const rawLayers = graphSpec?.layers ?? (Array.isArray(req.body?.layers) ? req.body.layers : null);
      if (!rawLayers || rawLayers.length < 1) { return res.status(400).json({ error: 'at least one layer is required' }); }
      const layers = [];
      for (let i = 0; i < rawLayers.length; i++) {
        const layer = rawLayers[i] || {};
        const rawDomain = String(layer.domain || '').toLowerCase();
        const domain = rawDomain === 'meta' || rawDomain === 'invented' || rawDomain === 'custom' ? 'freeform' : rawDomain;
        const prompt = typeof layer.prompt === 'string' ? layer.prompt.trim() : '';
        const code = typeof layer.code === 'string' ? layer.code.trim() : '';
        if (!COMPOSE_DOMAINS.has(domain)) {
          return res.status(400).json({ error: `layer ${i + 1}: unsupported medium "${layer.domain}"` });
        }
        if (!prompt && !code) {
          return res.status(400).json({ error: `layer ${i + 1}: a description is required` });
        }
        const spec = code ? { domain, prompt: prompt || 'existing layer', code } : { domain, prompt };
        if (layer.blendMode !== undefined) {
          const blendMode = String(layer.blendMode).toLowerCase();
          if (!COMPOSE_BLEND_MODES.has(blendMode)) {
            return res.status(400).json({ error: `layer ${i + 1}: unsupported blend mode "${layer.blendMode}"` });
          }
          spec.blendMode = blendMode;
        }
        if (layer.opacity !== undefined) {
          const opacity = Number(layer.opacity);
          if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
            return res.status(400).json({ error: `layer ${i + 1}: opacity must be between 0 and 1` });
          }
          spec.opacity = opacity;
        }
        layers.push(spec);
      }
      const spec = { layers };
      const source = graphSpec ?? req.body;
      if (typeof source?.title === 'string' && source.title.trim()) spec.title = source.title.trim();
      if (typeof source?.background === 'string' && source.background.trim()) spec.background = source.background.trim();
      if (Number.isSafeInteger(graphSpec?.maxProviderCalls)) { spec.maxProviderCalls = graphSpec.maxProviderCalls; }
      if (graphSpec?.creativeThesis) spec.creativeThesis = graphSpec.creativeThesis;
      const result = await commandBridge.composeStudioLayersGoverned(spec);
      return res.status(200).json({
        html: result.html,
        title: result.title,
        successCount: result.successCount,
        coupled: result.coupled,
        lane: result.lane,
        lineageId: result.lineageId,
        recipeDigest: result.recipeDigest,
        creativeRun: result.creativeRun,
        readiness: result.creativeRun?.readiness,
        layers: result.layers.map((l) => ({ domain: l.domain, blendMode: l.blendMode, opacity: l.opacity, generated: l.generated, error: l.error, seamGuarded: l.seamGuarded, })),
        renderGate: result.renderGate ? { verdict: result.renderGate.verdict } : undefined,
      });
    } catch (err) { return res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  let campaignState = null;
  async function buildStudioCampaignContext() {
    const liveDir = process.env.SINTER_WAVE8_LIVE_DIR;
    if (!liveDir) {
      throw new Error('Studio governed campaign requires SINTER_WAVE8_LIVE_DIR pointing to a prepared campaign directory');
    }
    const artifactsDir = path.join(liveDir, 'artifacts');
    const { loadProductionOwnerReviewPackage } = await import('../dist/cli/ProductionOwnerReview.js');
    const { CampaignService } = await import('../dist/creative-run/CampaignService.js');
    const { CreativeRunCoordinator } = await import('../dist/creative-run/CreativeRunCoordinator.js');
    const { createCampaignAuthority, FileCampaignAdmissionStore } = await import('../dist/runtime-core/CampaignOrigin.js');
    const { installCampaignLiveAuthority } = await import('../dist/cli/CampaignCli.js');
    const { assertWave8GovernedCampaignPreflight } = await import('../dist/llm/PreSpendInterlock.js');
    const signingKeyPath = process.env.SINTER_CAMPAIGN_SIGNING_KEY;
    const keyId = process.env.SINTER_CAMPAIGN_KEY_ID;
    const ledgerPath = process.env.SINTER_CAMPAIGN_ADMISSION_LEDGER;
    if (!signingKeyPath || !keyId || !ledgerPath) {
      throw new Error('Studio governed campaign requires SINTER_CAMPAIGN_SIGNING_KEY, SINTER_CAMPAIGN_KEY_ID, and SINTER_CAMPAIGN_ADMISSION_LEDGER');
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(artifactsDir, 'manifest.json'), 'utf8'));
    const input = JSON.parse(fs.readFileSync(path.join(artifactsDir, 'execution.json'), 'utf8'));
    const ownerReviewPackage = loadProductionOwnerReviewPackage(path.join(artifactsDir, 'owner-review.json'));
    ownerReviewPackage.assertManifestCoverage(manifest);
    installCampaignLiveAuthority();
    const coordinator = new CreativeRunCoordinator({
      campaignAuthority: createCampaignAuthority({ keyId, privateKeyPem: fs.readFileSync(signingKeyPath, 'utf8'), admissionStore: new FileCampaignAdmissionStore(ledgerPath), }),
      campaignPreflight: async () => assertWave8GovernedCampaignPreflight(),
    });
    const campaignService = CampaignService.shared(coordinator);
    return { manifest, input, ownerReviewPackage, campaignService };
  }
  app.post('/api/campaign/start', async (req, res) => {
    try {
      const ctx = await buildStudioCampaignContext();
      const briefs = ctx.manifest.briefs.map((brief) => ({ id: brief.id, title: brief.id, description: '', medium: 'visual', }));
      campaignState = {
        id: ctx.manifest.campaignRunId,
        manifest: ctx.manifest,
        input: ctx.input,
        ownerReviewPackage: ctx.ownerReviewPackage,
        campaignService: ctx.campaignService,
        briefs,
        candidates: [],
        reviews: [],
        decisions: {},
        status: 'frozen',
        frozenAt: new Date().toISOString(),
      };
      return res.status(200).json({ campaignId: campaignState.id, status: 'frozen', briefs });
    } catch (err) { return res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/campaign/execute', async (req, res) => {
    try {
      if (!campaignState) return res.status(400).json({ error: 'No frozen campaign. Call /api/campaign/start first.' });
      campaignState.status = 'executing';
      const { runGovernedCampaignStudioJourney } = await import('../dist/tui-bridge/CampaignStudio.js');
      const journey = await runGovernedCampaignStudioJourney(
        campaignState.campaignService,
        { entryPoint: 'studio-layers', requestKey: campaignState.manifest.campaignRunId },
        campaignState.manifest,
        campaignState.ownerReviewPackage.plan,
        {
          input: campaignState.input,
          ownerReviewBriefIds: campaignState.ownerReviewPackage.briefIds,
          ownerReviews: async (admission, candidateManifests) => campaignState.ownerReviewPackage.buildInputs(
            campaignState.campaignService, admission, campaignState.manifest, candidateManifests,
            await campaignState.ownerReviewPackage.captureEvidence(candidateManifests)),
        },
      );
      const executions = journey.result?.executions ?? [];
      const reservationDigest = journey.projection?.campaignFundingReservationDigest;
      for (let i = 0; i < executions.length; i += 1) {
        const execution = executions[i];
        const composition = execution?.composition;
        if (!composition) continue;
        const layers = Array.isArray(composition.layers) ? composition.layers : [];
        campaignState.candidates.push({
          id: `${campaignState.id}-candidate-${campaignState.candidates.length + 1}`,
          briefId: execution?.briefId ?? campaignState.briefs[i]?.id ?? null,
          layers,
          html: composition.playable ?? composition.html ?? '',
          successCount: layers.length || 1,
          creativeRun: { readiness: { state: 'campaign-governed', campaignFundingReservationDigest: reservationDigest } },
          generatedAt: new Date().toISOString(),
        });
      }
      campaignState.reviews = journey.ownerReviews ?? [];
      if (journey.closure) campaignState.decisions.closed = { value: true, recordedAt: new Date().toISOString() };
      campaignState.status = 'frozen';
      const candidate = campaignState.candidates[campaignState.candidates.length - 1] ?? null;
      return res.status(200).json({ candidate, totalCandidates: campaignState.candidates.length });
    } catch (err) {
      campaignState.status = 'frozen';
      return res.status(500).json({ error: sanitizeClientError(err) });
    }
  });
  app.get('/api/campaign/status', (_req, res) => {
    if (!campaignState) return res.status(200).json({ status: 'idle' });
    return res.status(200).json({
      campaignId: campaignState.id, status: campaignState.status,
      briefs: campaignState.briefs, candidateCount: campaignState.candidates.length,
      reviewCount: campaignState.reviews.length, decisions: campaignState.decisions,
      budget: campaignState.budget, frozenAt: campaignState.frozenAt,
    });
  });
  app.get('/api/campaign/candidates', (_req, res) => {
    if (!campaignState) return res.status(200).json({ candidates: [] });
    return res.status(200).json({ candidates: campaignState.candidates.map(c => ({ id: c.id, briefId: c.briefId, successCount: c.successCount, generatedAt: c.generatedAt, layerCount: c.layers?.length || 0, })) });
  });
  app.get('/api/campaign/candidate/:id', (req, res) => {
    if (!campaignState) return res.status(404).json({ error: 'No campaign' });
    const candidate = campaignState.candidates.find(c => c.id === req.params.id);
    if (!candidate) return res.status(404).json({ error: 'Candidate not found' });
    return res.status(200).json(candidate);
  });
  app.post('/api/campaign/decision', (req, res) => {
    if (!campaignState) return res.status(400).json({ error: 'No campaign' });
    const kind = String(req.body?.kind || '');
    if (!kind || kind === '__proto__' || kind === 'constructor' || kind === 'prototype') { return res.status(400).json({ error: 'Valid decision kind required' }); }
    campaignState.decisions[kind] = { value: req.body?.value, recordedAt: new Date().toISOString() };
    return res.status(200).json({ kind, ...campaignState.decisions[kind] });
  });
  app.get('/api/campaign/packets', (_req, res) => {
    if (!campaignState) return res.status(200).json({ packets: [] });
    return res.status(200).json({ packets: campaignState.briefs.map(brief => ({
      briefId: brief.id, title: brief.title,
      candidates: campaignState.candidates.filter(c => c.briefId === brief.id).map(c => ({ id: c.id, successCount: c.successCount, generatedAt: c.generatedAt, })),
    })) });
  });
  app.post('/api/dream', (_req, res) => res.status(410).json({ error: 'legacy dream remix retired', governedEndpoint: '/api/liminal/dream', }));
  app.post('/api/taste/train', async (_req, res) => {
    try {
      const { TasteLearningService } = await import('../dist/learning/index.js');
      const { SinterFS } = await import('../dist/fs/index.js');
      const { resolveSinterProjectRoot } = await import('../dist/fs/projectRoot.js');
      const sinterFs = SinterFS.open(resolveSinterProjectRoot());
      try {
        const summary = await new TasteLearningService(sinterFs).trainFromProject();
        return res.status(200).json({
          trained: Boolean(summary.persisted && summary.weights),
          archiveEntryCount: summary.archiveEntryCount ?? 0,
          preferenceEventCount: summary.preferenceEventCount ?? 0,
          pairCount: summary.pairCount ?? 0,
          reason: summary.reason ?? null,
        });
      } finally {
        sinterFs.close();
      }
    } catch (err) { return res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/garden', async (_req, res) => {
    try {
      const { GardenPolicy } = await import('../dist/autonomy/GardenPolicy.js');
      const { StagnationDetector } = await import('../dist/autonomy/StagnationDetector.js');
      const { SinterFS } = await import('../dist/fs/index.js');
      const { EmergenceHooks } = await import('../dist/emergence/index.js');
      const sinterFs = SinterFS.open(process.cwd());
      try {
        const cells = new EmergenceHooks(sinterFs).getArchive().getAllCells();
        const policy = new GardenPolicy();
        const health = policy.getHealthMonitor().measure(cells);
        const stag = new StagnationDetector().detect(policy.getHealthMonitor().getHistory());
        return res.status(200).json({
          health: { score: health.healthScore, level: health.healthLevel, archiveSize: health.archiveSize, occupancy: health.nicheOccupancy, },
          stagnation: { isStagnant: stag.isStagnant, severity: stag.severity },
        });
      } finally {
        sinterFs.close();
      }
    } catch (err) { return res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/market', async (_req, res) => {
    try {
      const { collectWave7RepositoryReleaseTruth } = await import('../dist/runtime-core/Wave7RepositoryReleaseTruth.js');
      const status = collectWave7RepositoryReleaseTruth(process.cwd());
      return res.status(200).json({ status });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/run', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      if (!prompt) { return res.status(400).json({ error: 'prompt is required' }); }
      const mode = req.body?.mode === 'organism' ? 'organism' : 'p5';
      const traits = req.body?.traits && typeof req.body.traits === 'object' ? req.body.traits : {};
      const projectName = req.body?.project || `gui-${Date.now()}`;
      const maxIterations = Math.min(20, Math.max(1, parseInt(req.body?.maxIterations, 10) || 3));
      if (mode === 'organism') {
        const cfgPath = getConfigPath();
        const userConfig = unwrapConfigResult(await loadConfig(cfgPath));
        const projectConfig = unwrapConfigResult(await loadProjectConfig(cwd));
        const galleryPath = userConfig?.galleryPath ?? projectConfig?.galleryPath ?? DEFAULTS.galleryPath;
        let resolvedGallery;
        try { resolvedGallery = validateGalleryPath(galleryPath); }
        catch { return res.status(400).json({ error: 'Invalid gallery path' }); }
        let safeProjectName;
        try { safeProjectName = validateGalleryProjectName(resolvedGallery, String(projectName)); }
        catch { return res.status(400).json({ error: 'Invalid project path' }); }
        const gallery = new Gallery(resolvedGallery);
        const useLLM = req.body?.useLLM !== false;
        if (useLLM) {
          const { generateMusicToVisual } = await import('../dist/index.js');
          const llmIterations = Math.min(5, maxIterations);
          for (let i = 1; i <= llmIterations; i++) {
            const timeoutSignal = AbortSignal.timeout(60_000);
            const result = await governedLive('gui-run-organism', `${prompt}#${i}`, () => new Promise((resolve, reject) => {
              const onAbort = () => reject(new Error('Organism generation timed out'));
              timeoutSignal.addEventListener('abort', onAbort, { once: true });
              generateMusicToVisual(prompt, { traits: { bpm: traits.bpm, palette: traits.palette } })
                .then((val) => { timeoutSignal.removeEventListener('abort', onAbort); resolve(val); }, (err) => { timeoutSignal.removeEventListener('abort', onAbort); reject(err); });
            }));
            await gallery.saveOrganism(safeProjectName, i, result.musicCode, result.visualCode);
          }
        } else {
          for (let i = 1; i <= maxIterations; i++) {
            const result = buildDeterministicOrganism(`${prompt} iteration ${i}`, traits);
            await gallery.saveOrganism(safeProjectName, i, result.musicCode, result.visualCode);
          }
        }
        const dateStr = new Date().toISOString().split('T')[0];
        const projectDirName = `${dateStr}--${safeProjectName}`;
        return res.status(200).json({ ok: true, result: { code: '', iterations: maxIterations, completed: true, reason: 'organism run', finalScore: null, unscored: true, project: projectName }, projectDirName, });
      }
      const runtime = await productionRuntime();
      const command = runtime.createCommand({ prompt, domain: 'p5', layers: ['p5-composition'], maxTransportAttempts: 2 });
      const projection = await runtime.port.submitCreate('studio', command);
      const artifact = await runtime.port.verifiedArtifact(command.idempotencyKey);
      res.status(200).json({
        ok: true,
        result: { code: artifact.source, iterations: 1, completed: true, reason: 'governed-product-create', finalScore: projection.result.evaluation.score, project: projectName, },
        projectDirName: null,
      });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  const liveSyncPrompt = async (prompt) => {
    const { liveSettingsFromProjectConfig, withLiveSync } = await import('../dist/music/liveSyncContract.js');
    const { loadProjectConfig } = await import('../dist/config/ConfigLoader.js');
    return withLiveSync(prompt, liveSettingsFromProjectConfig(unwrapConfigResult(await loadProjectConfig(process.cwd()))));
  };
  const governedLive = async (surface, prompt, effect) => {
    const { runProductionCliProviderEffect } = await import('../dist/cli/LiminalProductionProviderEffect.js');
    return runProductionCliProviderEffect({
      idempotencyKey: `production-live-music:${surface}:${crypto.randomUUID()}`,
      binding: { surface, prompt }, effect });
  };
  app.post('/api/live-music/music', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : 'ambient';
      const { generateMusic } = await import('../dist/index.js');
      const synced = await liveSyncPrompt(prompt);
      const out = await governedLive('gui-live-music', prompt, () => generateMusic({ prompt: synced, sourcePrompt: prompt, platform: 'strudel' }));
      res.status(200).json({ code: out.code, source: out.source });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/live-music/visuals', async (req, res) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : 'reactive';
      const { generateVisuals } = await import('../dist/index.js');
      const synced = await liveSyncPrompt(prompt);
      const out = await governedLive('gui-live-visuals', prompt, () => generateVisuals({ prompt: synced, platform: 'hydra' }));
      res.status(200).json({ code: out.code });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/merge', async (req, res) => {
    try {
      const dirName = req.body?.dirName;
      const versionA = parseInt(req.body?.versionA, 10);
      const versionB = parseInt(req.body?.versionB, 10);
      if (!dirName || !Number.isInteger(versionA) || !Number.isInteger(versionB) || versionA < 1 || versionB < 1) { return res.status(400).json({ error: 'dirName, versionA, versionB (positive integers) are required' }); }
      const cfgPath = getConfigPath();
      const userConfig = unwrapConfigResult(await loadConfig(cfgPath));
      const projectConfig = unwrapConfigResult(await loadProjectConfig(cwd));
      const galleryPath = userConfig?.galleryPath ?? projectConfig?.galleryPath ?? DEFAULTS.galleryPath;
      let resolvedGallery;
      try { resolvedGallery = validateGalleryPath(galleryPath); } catch { return res.status(400).json({ error: 'Invalid gallery path' }); }
      let safeDirName;
      try { safeDirName = validateGalleryProjectName(resolvedGallery, dirName); } catch { return res.status(400).json({ error: 'Invalid project path' }); }
      const gallery = new Gallery(resolvedGallery);
      const history = await gallery.loadHistoryFromDir(safeDirName);
      const iterA = history.find((i) => i.version === versionA);
      const iterB = history.find((i) => i.version === versionB);
      if (!iterA || !iterB) { return res.status(400).json({ error: 'One or both versions not found', code: 'VERSIONS_NOT_FOUND' }); }
      const codeA = 'code' in iterA ? iterA.code : null;
      const codeB = 'code' in iterB ? iterB.code : null;
      if (codeA != null && codeB != null) {
        const { mergeSketchCode } = await import('../dist/utils/mergeSketchCode.js');
        const merged = mergeSketchCode(codeA, codeB);
        return res.status(200).json({ proposed: { type: 'p5', code: merged } });
      }
      const musicA = iterA.type === 'organism' ? iterA.musicCode : '';
      const visualA = iterA.type === 'organism' ? iterA.visualCode : '';
      const musicB = iterB.type === 'organism' ? iterB.musicCode : '';
      const visualB = iterB.type === 'organism' ? iterB.visualCode : '';
      const proposed = { type: 'organism', musicCode: musicA || musicB, visualCode: visualB || visualA };
      res.status(200).json({ proposed });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/approve', async (req, res) => {
    try {
      const dirName = req.body?.dirName;
      const proposed = req.body?.proposed;
      if (!dirName || !proposed) { return res.status(400).json({ error: 'dirName and proposed are required' }); }
      if (proposed.type && !['p5', 'organism'].includes(proposed.type)) { return res.status(400).json({ error: 'Invalid proposed type' }); }
      const cfgPath = getConfigPath();
      const userConfig = unwrapConfigResult(await loadConfig(cfgPath));
      const projectConfig = unwrapConfigResult(await loadProjectConfig(cwd));
      const galleryPath = userConfig?.galleryPath ?? projectConfig?.galleryPath ?? DEFAULTS.galleryPath;
      let resolvedGallery;
      try { resolvedGallery = validateGalleryPath(galleryPath); } catch { return res.status(400).json({ error: 'Invalid gallery path' }); }
      let safeDirName;
      try { safeDirName = validateGalleryProjectName(resolvedGallery, dirName); } catch { return res.status(400).json({ error: 'Invalid project path' }); }
      const gallery = new Gallery(resolvedGallery);
      const history = await gallery.loadHistoryFromDir(safeDirName);
      const nextVersion = history.length === 0 ? 1 : Math.max(...history.map((i) => i.version)) + 1;
      const projectName = safeDirName.replace(/^\d{4}-\d{2}-\d{2}--/, '');
      if (proposed.type === 'organism' && proposed.musicCode != null && proposed.visualCode != null) {
        await gallery.saveOrganism(projectName, nextVersion, proposed.musicCode, proposed.visualCode);
        logSecurityEvent({ type: 'gallery_write', severity: 'low', message: `Saved organism ${projectName} v${nextVersion}`, context: { endpoint: '/api/approve' } });
      } else {
        const code = proposed.code != null ? proposed.code : (proposed.musicCode || '') + '\n' + (proposed.visualCode || '');
        await gallery.saveIteration(projectName, nextVersion, code);
        logSecurityEvent({ type: 'gallery_write', severity: 'low', message: `Saved iteration ${projectName} v${nextVersion}`, context: { endpoint: '/api/approve' } });
      }
      res.status(200).json({ ok: true, version: nextVersion });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/propose-mutate', async (req, res) => {
    try {
      const dirName = req.body?.dirName;
      const version = parseInt(req.body?.version, 10);
      const traits = req.body?.traits && typeof req.body.traits === 'object' ? req.body.traits : {};
      const creative = req.body?.creative === true;
      if (!dirName || !Number.isInteger(version) || version < 1) { return res.status(400).json({ error: 'dirName and version (positive integer) are required' }); }
      const cfgPath = getConfigPath();
      const userConfig = unwrapConfigResult(await loadConfig(cfgPath));
      const projectConfig = unwrapConfigResult(await loadProjectConfig(cwd));
      const galleryPath = userConfig?.galleryPath ?? projectConfig?.galleryPath ?? DEFAULTS.galleryPath;
      let resolvedGallery;
      try { resolvedGallery = validateGalleryPath(galleryPath); } catch { return res.status(400).json({ error: 'Invalid gallery path' }); }
      let safeDirName;
      try { safeDirName = validateGalleryProjectName(resolvedGallery, dirName); } catch { return res.status(400).json({ error: 'Invalid project path' }); }
      const gallery = new Gallery(resolvedGallery);
      const history = await gallery.loadHistoryFromDir(safeDirName);
      const iter = history.find((i) => i.version === version);
      if (!iter) return res.status(400).json({ error: 'Version not found', code: 'VERSION_NOT_FOUND' });
      const prompt = req.body?.prompt || 'ambient';
      if (creative) {
        const { LLMClient } = await import('../dist/llm/LLMClient.js');
        const { assertWithinBudget } = await import('../dist/llm/ProviderBudgetLedger.js');
        const client = new LLMClient();
        const cfg = client.getConfig();
        if (cfg.baseUrl && cfg.model) assertWithinBudget(cfg.baseUrl, cfg.model);
        const musicCode = iter.type === 'organism' ? iter.musicCode : iter.code;
        const visualCode = iter.type === 'organism' ? iter.visualCode : iter.code;
        const timeoutSignal = AbortSignal.timeout(60_000);
        const resp = await governedLive('gui-propose-mutate', prompt, () => new Promise((resolve, reject) => {
          const onAbort = () => reject(new Error('Mutation request timed out'));
          timeoutSignal.addEventListener('abort', onAbort, { once: true });
          client.improveP5Sketch(musicCode + '\n\n' + visualCode)
            .then((val) => { timeoutSignal.removeEventListener('abort', onAbort); resolve(val); }, (err) => { timeoutSignal.removeEventListener('abort', onAbort); reject(err); });
        }));
        return res.status(200).json({ proposed: { type: 'p5', code: resp.code } });
      }
      const seed = iter.type === 'organism' ? { musicCode: iter.musicCode, visualCode: iter.visualCode } : { musicCode: '', visualCode: iter.code || '' };
      const proposed = buildDeterministicOrganism(prompt, traits, seed);
      res.status(200).json({ proposed });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/seeds', (_req, res) => {
    try {
      const seedsPath = path.join(cwd, 'compost', 'seeds', 'seeds.json');
      if (!fs.existsSync(seedsPath)) { return res.json({ seeds: [], total: 0 }); }
      const raw = fs.readFileSync(seedsPath, 'utf-8');
      const seeds = JSON.parse(raw);
      const total = Array.isArray(seeds) ? seeds.length : 0;
      res.json({ seeds: Array.isArray(seeds) ? seeds : [], total });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.get('/api/compost/status', async (_req, res) => {
    try {
      const { CompostMill } = await import('../dist/compost/CompostMill.js');
      const { LLMClient } = await import('../dist/llm/LLMClient.js');
      const llm = new LLMClient({ role: 'generator' });
      const mill = new CompostMill(llm);
      const status = await mill.statusAsync();
      res.json(status);
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  const sseClients = new Set();
  eventBus.onEvent((event) => {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of sseClients) {
      try { client.write(payload); } catch { sseClients.delete(client); }
    }
  });
  app.get('/api/events', validateSSEOrigin, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    setStudioCommonSecurityHeaders(res);
    res.flushHeaders();
    res.write(': connected\n\n');
    const recent = eventBus.getRecentEvents();
    for (const event of recent) {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    req.on('error', () => sseClients.delete(res));
    res.on('error', () => sseClients.delete(res));
  });
  app.get('/api/status', async (_req, res) => {
    try {
      const { CompostMill } = await import('../dist/compost/CompostMill.js');
      const { mergeConfig } = await import('../dist/compost/defaults.js');
      const { LLMClient } = await import('../dist/llm/LLMClient.js');
      const llm = new LLMClient({ role: 'generator' });
      const mill = new CompostMill(llm, mergeConfig());
      const millStatus = await mill.statusAsync();
      res.json({
        heapSize: millStatus.heapSize,
        heapFileCount: millStatus.heapFileCount,
        seedCount: millStatus.seedCount,
        soupRunning: millStatus.soupRunning,
        loopProgress: null,
        recentEvents: eventBus.getRecentEvents().slice(-20),
      });
    } catch (err) {
      res.status(200).json({ degraded: true, error: sanitizeClientError(err), heapSize: 0, heapFileCount: 0, seedCount: 0, soupRunning: false, loopProgress: null, recentEvents: [], });
    }
  });
  app.get('/api/compost/dashboard', async (_req, res) => {
    try {
      const { CompostMill } = await import('../dist/compost/CompostMill.js');
      const { mergeConfig } = await import('../dist/compost/defaults.js');
      const { LLMClient } = await import('../dist/llm/LLMClient.js');
      const llm = new LLMClient({ role: 'generator' });
      const mill = new CompostMill(llm, mergeConfig());
      const [millStatus, topSeeds, seedCount] = await Promise.all([mill.statusAsync(), mill.getTopSeeds(10), mill.getSeedCount(),]);
      res.json({
        heap: { size: millStatus.heapSize, fileCount: millStatus.heapFileCount },
        seeds: { count: seedCount, top: topSeeds.map(s => ({ id: s.id, score: s.score, domain: s.source?.domains?.[0] ?? 'unknown', preview: s.content.slice(0, 100) })) },
        soup: { running: millStatus.soupRunning },
        shouldAutoDigest: await mill.shouldAutoDigest(),
      });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  app.post('/api/compost/add', async (req, res) => {
    try {
      const dirName = req.body?.dirName;
      const version = parseInt(req.body?.version, 10);
      if (!dirName || !Number.isInteger(version) || version < 1) { return res.status(400).json({ error: 'dirName and version (positive integer) are required' }); }
      const cfgPath = getConfigPath();
      const userConfig = unwrapConfigResult(await loadConfig(cfgPath));
      const projectConfig = unwrapConfigResult(await loadProjectConfig(cwd));
      const galleryPath = userConfig?.galleryPath ?? projectConfig?.galleryPath ?? DEFAULTS.galleryPath;
      let resolvedGallery;
      try { resolvedGallery = validateGalleryPath(galleryPath); } catch { return res.status(400).json({ error: 'Invalid gallery path' }); }
      let safeDirName;
      try { safeDirName = validateGalleryProjectName(resolvedGallery, dirName); } catch { return res.status(400).json({ error: 'Invalid project path' }); }
      const gallery = new Gallery(resolvedGallery);
      const history = await gallery.loadHistoryFromDir(safeDirName);
      const iter = history.find((i) => i.version === version);
      if (!iter) return res.status(400).json({ error: 'Version not found' });
      const { CompostMill } = await import('../dist/compost/CompostMill.js');
      const { mergeConfig } = await import('../dist/compost/defaults.js');
      const { LLMClient } = await import('../dist/llm/LLMClient.js');
      const llm = new LLMClient({ role: 'generator' });
      const mill = new CompostMill(llm, mergeConfig());
      const code = 'code' in iter ? iter.code : (iter.musicCode + '\n' + iter.visualCode);
      const fs = await import('fs/promises');
      const tmpDir = path.join(cwd, 'compost', 'heap', '_gui');
      await fs.mkdir(tmpDir, { recursive: true });
      const tmpFile = path.join(tmpDir, `gui-${safeDirName}-v${version}.js`);
      await fs.writeFile(tmpFile, code, 'utf-8');
      await mill.add([tmpFile]);
      res.json({ ok: true, message: 'Added to compost heap' });
    } catch (err) { res.status(500).json({ error: sanitizeClientError(err) }); }
  });
  return app;
}
export default createApp;
