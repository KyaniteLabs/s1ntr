/**
 * M14: Supply Chain Guardrail
 *
 * Audits dependencies and generates SBOM.
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFile } from 'fs/promises';
import { Logger } from '../../utils/Logger.js';
import { GuardrailRule, GuardrailResult, ExecutionContext, GuardrailTier, } from '../core/types.js';
const execFileAsync = promisify(execFile);
interface Vulnerability { package: string; severity: 'low' | 'moderate' | 'high' | 'critical'; advisory: string; }
interface AuditResult {
  vulnerabilities: Vulnerability[];
  totalDependencies: number;
  outdatedDependencies: string[];
  status: 'ok' | 'project-root-unresolved' | 'audit-command-unavailable' | 'audit-output-invalid';
  reason?: string;
  projectRoot?: string;
}
type SBOMResult = Record<string, unknown> & {
  specVersion: string;
  components: Array<Record<string, unknown>>;
  generationStatus: 'ok' | 'project-root-unresolved' | 'sbom-command-unavailable' | 'sbom-output-invalid';
  generationReason?: string;
  projectRoot?: string;
};
function makeAuditFallback(
  status: AuditResult['status'], reason?: string, projectRoot?: string,
): AuditResult { return { vulnerabilities: [], totalDependencies: 0, outdatedDependencies: [], status, reason, projectRoot, }; }
function makeSBOMFallback(
  status: SBOMResult['generationStatus'], reason?: string, projectRoot?: string,
): SBOMResult { return { specVersion: '1.4', components: [], generationStatus: status, generationReason: reason, projectRoot, }; }
async function findProjectRoot(): Promise<string> {
  try {
    const result = await execFileAsync('git', ['rev-parse', '--show-toplevel'], { timeout: 5000, maxBuffer: 1024 * 1024, });
    const gitRoot = result.stdout.trim();
    if (gitRoot) {
      await readFile(join(gitRoot, 'package.json'), 'utf8');
      return gitRoot;
    }
  } catch {
    // Git not available or not a git repo, fall through to file-based search
  }
  let current = process.cwd();
  for (let i = 0; i < 20; i++) {
    try {
      await readFile(join(current, 'package.json'), 'utf8');
      return current;
    } catch {
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  current = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 20; i++) {
    try {
      await readFile(join(current, 'package.json'), 'utf8');
      return current;
    } catch {
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  Logger.warn('SupplyChainGuardrail', 'Could not find project root with package.json, using cwd');
  return process.cwd();
}
const AUDIT_TIMEOUT_MS = 30_000;
async function runNpmAudit(): Promise<AuditResult> {
  let projectRoot: string;
  try {
    projectRoot = await findProjectRoot();
  } catch (err) {
    Logger.warn('SupplyChainGuardrail', 'Failed to find project root for npm audit:', err);
    return makeAuditFallback('project-root-unresolved', err instanceof Error ? err.message : String(err),);
  }
  let stdout: string;
  try {
    const result = await execFileAsync('npm', ['audit', '--json'], { cwd: projectRoot, timeout: AUDIT_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },);
    stdout = result.stdout;
  } catch (err: unknown) {
    const execErr = err as { stdout?: string };
    if (execErr.stdout) { stdout = execErr.stdout; } else { return makeAuditFallback( 'audit-command-unavailable', err instanceof Error ? err.message : String(err), projectRoot, ); }
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    Logger.warn('SupplyChainGuardrail', 'Failed to parse npm audit JSON output:', err);
    return makeAuditFallback('audit-output-invalid', err instanceof Error ? err.message : String(err), projectRoot,);
  }
  const vulnerabilities: Vulnerability[] = [];
  const vulnsMap = parsed.vulnerabilities as | Record<string, Record<string, unknown>> | undefined;
  if (vulnsMap && typeof vulnsMap === 'object') {
    for (const [pkgName, info] of Object.entries(vulnsMap)) {
      if (!info || typeof info !== 'object') continue;
      const severity = info.severity as string | undefined;
      const advisory = info.advisory as string | undefined;
      const title = info.title as string | undefined;
      let advisoryText = advisory || title || '';
      const via = info.via as Array<Record<string, unknown>> | undefined;
      if (!advisoryText && Array.isArray(via)) { advisoryText = via .map((v) => (typeof v === 'object' && v.title ? String(v.title) : '')) .filter(Boolean) .join('; '); }
      const validSeverities = ['low', 'moderate', 'high', 'critical'] as const;
      const normalizedSeverity = validSeverities.includes(severity as (typeof validSeverities)[number],) ? (severity as Vulnerability['severity']) : 'low';
      vulnerabilities.push({
        package: pkgName,
        severity: normalizedSeverity,
        advisory: advisoryText || `Vulnerability in ${pkgName}`,
      });
    }
  }
  let totalDependencies = 0;
  const metadata = parsed.metadata as Record<string, unknown> | undefined;
  if (metadata) {
    const deps = metadata.dependencies as Record<string, unknown> | undefined;
    if (deps) {
      const prod = typeof deps.production === 'number' ? deps.production : 0;
      const dev = typeof deps.development === 'number' ? deps.development : 0;
      totalDependencies = prod + dev;
    }
  }
  const outdatedDependencies: string[] = [];
  if (vulnsMap) {
    for (const [pkgName, info] of Object.entries(vulnsMap)) {
      if (
        info && typeof info === 'object' && (info.severity === 'high' || info.severity === 'critical')
      ) { outdatedDependencies.push(pkgName); }
    }
  }
  return { vulnerabilities, totalDependencies, outdatedDependencies, status: 'ok', projectRoot, };
}
async function generateSBOM(): Promise<SBOMResult> {
  let projectRoot: string;
  try {
    projectRoot = await findProjectRoot();
  } catch (err) {
    Logger.warn('SupplyChainGuardrail', 'Failed to find project root for SBOM generation:', err);
    return makeSBOMFallback('project-root-unresolved', err instanceof Error ? err.message : String(err),);
  }
  let stdout: string;
  try {
    const result = await execFileAsync('npm', ['ls', '--json', '--all'], { cwd: projectRoot, timeout: AUDIT_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 },);
    stdout = result.stdout;
  } catch (err: unknown) {
    const execErr = err as { stdout?: string };
    if (execErr.stdout) { stdout = execErr.stdout; } else { return makeSBOMFallback( 'sbom-command-unavailable', err instanceof Error ? err.message : String(err), projectRoot, ); }
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    Logger.warn('SupplyChainGuardrail', 'Failed to parse npm ls JSON output for SBOM:', err);
    return makeSBOMFallback('sbom-output-invalid', err instanceof Error ? err.message : String(err), projectRoot,);
  }
  const components: Array<Record<string, unknown>> = [];
  const visited = new Set<string>();
  function walkDeps(deps: Record<string, Record<string, unknown>> | undefined): void {
    if (!deps || typeof deps !== 'object') return;
    for (const [name, info] of Object.entries(deps)) {
      if (!info || typeof info !== 'object') continue;
      const version = (info.version as string) || 'unknown';
      const key = `${name}@${version}`;
      if (visited.has(key)) continue;
      visited.add(key);
      const component: Record<string, unknown> = { name, version, };
      const resolved = info.resolved as string | undefined;
      if (resolved) { component.resolved = resolved; }
      components.push(component);
      const childDeps = info.dependencies as | Record<string, Record<string, unknown>> | undefined;
      if (childDeps) { walkDeps(childDeps); }
    }
  }
  const rootDeps = parsed.dependencies as | Record<string, Record<string, unknown>> | undefined;
  walkDeps(rootDeps);
  return { specVersion: '1.4', components, generationStatus: 'ok', projectRoot, };
}
/**
 * M14 Supply Chain Guardrail
 */
export const SupplyChainGuardrail: GuardrailRule = {
  id: 'guardrail-m14-supply-chain',
  description: 'Audits dependencies and generates SBOM',
  tier: GuardrailTier.ADVISORY,
  category: 'compliance',
  async evaluate(_context: ExecutionContext): Promise<GuardrailResult> {
    const audit = await runNpmAudit();
    if (audit.status !== 'ok') {
      return {
        passed: false,
        guardrailId: this.id,
        severity: 'warning',
        message: 'Supply chain audit could not complete',
        details: { auditStatus: audit.status, reason: audit.reason, projectRoot: audit.projectRoot, totalDependencies: audit.totalDependencies, },
        suggestion: 'Verify npm audit --json runs in the project root and that dependency metadata is accessible',
      };
    }
    const criticalVulns = audit.vulnerabilities.filter(v => v.severity === 'critical' || v.severity === 'high');
    if (criticalVulns.length > 0) {
      return {
        passed: false,
        guardrailId: this.id,
        severity: 'warning',
        message: `${criticalVulns.length} critical/high vulnerabilities found`,
        details: { vulnerabilities: criticalVulns, totalDependencies: audit.totalDependencies, },
        suggestion: 'Run npm audit fix or update dependencies',
      };
    }
    return {
      passed: true,
      guardrailId: this.id,
      message: 'Supply chain check passed',
      details: { auditStatus: audit.status, projectRoot: audit.projectRoot, totalDependencies: audit.totalDependencies, vulnerabilities: audit.vulnerabilities.length, },
    };
  },
};
export { runNpmAudit, generateSBOM };
export type { Vulnerability, AuditResult, SBOMResult };
