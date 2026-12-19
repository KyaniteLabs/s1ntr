#!/usr/bin/env node
// Check the production router without generating, spending, or writing labels.
import { pathToFileURL } from 'node:url';
import { PUBLIC_MEDIUMS, resolveMediumName } from '../../dist/types/mediumNames.js';
import { runCreativeDomainGauntlet } from '../../dist/runtime-core/CreativeDomainGauntlet.js';
import { detectPromptDomain } from '../../dist/core/detectPromptDomain.js';
import { DOMAIN_TEMPLATES } from '../quality/self-improve-domains.mjs';

const normalize = id => id === 'shader' ? 'glsl' : resolveMediumName(id);
const expected = PUBLIC_MEDIUMS.map(normalize);

export async function verifyDomains({ domain, ratchet = false } = {}) {
  const checks = runCreativeDomainGauntlet();
  const requested = domain ? [normalize(domain)] : expected;
  const domains = [];
  for (const id of requested) {
    const rows = checks.domains.filter(d => d.id === id);
    const template = DOMAIN_TEMPLATES[id];
    const prompts = [];
    if (rows.length === 1) prompts.push(rows[0].prompt);
    if (template) {
      prompts.push(template('a tidal pool at dusk'));
      if (ratchet) prompts.push(template('asymmetric, smooth, sparse forms crossed with a dense cluster'));
    }
    const routes = [];
    for (const prompt of prompts) routes.push(await detectPromptDomain(prompt) ?? null);
    const ok = rows.length === 1 && rows[0].status === 'pass' && routes.length === (ratchet ? 3 : 2)
      && routes.every(route => route === id);
    domains.push({ id, ok, routes, source: rows[0]?.checks ?? null });
  }
  const passed = domains.filter(d => d.ok).length;
  return { mode: 'offline-routing', total: domains.length, passed, domains,
    ok: passed === domains.length && domains.length > 0 && (!ratchet || domain ||
      (checks.total === expected.length && Object.keys(DOMAIN_TEMPLATES).length === expected.length)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const ratchet = args.at(-1) === '--ratchet';
  if (ratchet) args.pop();
  const all = args.length === 1 && args[0] === '--all';
  const one = args.length === 2 && args[0] === '--domain' && expected.includes(normalize(args[1]));
  if (!all && !one) {
    console.error('Usage: node scripts/domains/gauntlet.mjs (--all | --domain MEDIUM) [--ratchet]');
    process.exitCode = 2;
  } else {
    const report = await verifyDomains({ domain: one ? args[1] : undefined, ratchet });
    console.log(JSON.stringify(report));
    if (!report.ok) process.exitCode = 1;
  }
}
