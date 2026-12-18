/**
 * CycleDriver — the 7-stage atelier cycle with per-stage checkpoints (PRD A6):
 * select niche → author directive → generate → deterministic gates →
 * render+screenshot+diff → vision ensemble → accept.
 *
 * Sovereignty (Sol v4/v5.1): evaluator assets are read-only here; the driver only
 * CONSUMES them. Telemetry/engagement axes are capped in GuiEvolution.composite.
 */
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomicSync } from '../utils/atomicWrite.js';
import { Logger } from '../utils/Logger.js';
import { TASK_AXES } from './GuiSpec.js';
import type {
  AcceptDecision, AtelierMetrics, CycleReport, EnsembleVerdict, ElementCritique,
  MutationDirective, EnsembleFailure,
} from './GuiSpec.js';
import { evaluateFitness, paretoImproves, deterministicTie } from './FitnessStack.js';
import { GuiEvolution, type LibraryEntry } from './GuiEvolution.js';

export interface RenderPort {
  renderHtml(html: string): Promise<{ succeeded: boolean; runtimeErrors: number; renderMs: number; screenshotBase64?: string }>;
}

export interface CycleDriverOptions {
  readonly rootDir: string;
  readonly brain: import('./GuiSpec.js').AtelierTransport;
  readonly generator: import('./GuiSpec.js').AtelierTransport;
  readonly eyes: readonly import('./GuiSpec.js').AtelierTransport[];
  readonly renderer: RenderPort;
  readonly evolution: GuiEvolution;
  readonly baseHtml: string;
  readonly requiredControls: readonly string[];
  readonly specBrief: string;
  readonly now?: () => Date;
}

type Stage = 'selected' | 'directed' | 'generated' | 'gated' | 'rendered' | 'critiqued' | 'decided';

interface Checkpoint {
  readonly cycleId: string;
  readonly cycle: number;
  readonly stage: Stage;
  readonly nicheKey: string;
  readonly directive?: MutationDirective;
  readonly html?: string;
  readonly metrics?: AtelierMetrics;
  readonly ensemble?: EnsembleVerdict;
  readonly report?: CycleReport;
}

export class CycleDriver {
  constructor(private readonly options: CycleDriverOptions) {}

  private cyclesDir(): string {
    return join(this.options.rootDir, '.omx', 'atelier', 'cycles');
  }

  private seedsDir(): string {
    return join(this.options.rootDir, '.omx', 'atelier', 'seeds');
  }

  private loadCheckpoint(cycleId: string): Checkpoint | null {
    const path = join(this.cyclesDir(), cycleId, 'checkpoint.json');
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as Checkpoint : null;
  }

  private saveCheckpoint(cp: Checkpoint): void {
    const dir = join(this.cyclesDir(), cp.cycleId);
    mkdirSync(dir, { recursive: true });
    if (cp.stage === 'generated' && cp.html) writeFileAtomicSync(join(dir, 'candidate.html'), cp.html);
    writeFileAtomicSync(join(dir, 'checkpoint.json'), JSON.stringify(cp, null, 2));
  }

  /** Element-anchored rationales → seeds JSONL (PRD fix 2: exact path + ingest contract). */
  private writeSeeds(cycleId: string, cycle: number, critiques: readonly ElementCritique[]): string {
    mkdirSync(this.seedsDir(), { recursive: true });
    const path = join(this.seedsDir(), `cycle-${cycle}.jsonl`);
    const lines = critiques.map(c => JSON.stringify({
      kind: 'atelier-rationale', cycle, cycleId, ...c,
      ingestedBy: `node bin/sinter compost add ${path}`,
    }));
    writeFileAtomicSync(path, lines.join('\n') + '\n');
    return path;
  }

  async runCycle(cycle: number): Promise<CycleReport> {
    // Stable id per cycle index: crash-resume actually finds prior state
    // (review critical 3a — randomUUID made checkpoint lookup dead code).
    const cycleId = `cycle-${cycle}`;
    const startedAt = (this.options.now?.() ?? new Date()).toISOString();
    const existingCp = this.loadCheckpoint(cycleId);
    if (existingCp && (existingCp.cycle !== cycle || existingCp.cycleId !== cycleId)) {
      throw new Error('ATELIER_CHECKPOINT_MISMATCH: ' + cycleId);
    }
    if (existingCp?.stage === 'decided') {
      // The atomic decision is authoritative. A missing report projection
      // must never generate or pay for another candidate with the same ID.
      const reportPath = join(this.cyclesDir(), cycleId, 'report.json');
      const text = existsSync(reportPath) ? readFileSync(reportPath, 'utf8') : '';
      let report = existingCp.report;
      if (!report) {
        // Legacy checkpoints stored the decision only in the report.
        try { report = JSON.parse(text) as CycleReport; }
        catch (cause) { throw new Error('ATELIER_REPORT_INVALID: ' + cycleId, { cause }); }
      }
      if (report?.cycle !== cycle || report.nicheKey !== existingCp.nicheKey || !report.gates
        || !report.completedAt || !report.metrics || typeof report.decision?.accepted !== 'boolean'
        || !report.directive?.id || report.directive.id !== existingCp.directive?.id) {
        throw new Error('ATELIER_REPORT_INVALID: ' + cycleId);
      }
      if (existingCp.report && text !== JSON.stringify(report, null, 2)) {
        Logger.warn('CycleDriver', 'restoring decision report from checkpoint', cycleId);
        writeFileAtomicSync(reportPath, JSON.stringify(report, null, 2));
      }
      this.restoreAdmission(existingCp, report);
      return report;
    }
    let cp: Checkpoint = existingCp ?? { cycleId, cycle, stage: 'selected', nicheKey: this.options.evolution.selectNiche() };

    if (!cp.directive) {
      const incumbent = this.options.evolution.getIncumbent();
      const directive = await this.options.brain.authorDirective({
        nicheKey: cp.nicheKey,
        incumbents: incumbent ? [JSON.stringify(incumbent.metrics)] : [],
        librarySummaries: this.options.evolution.allEntries().slice(-5).map(e => e.nicheKey),
      });
      if (directive.verifyingMetric !== 'runtimeErrors' && !TASK_AXES.includes(directive.verifyingMetric)) {
        throw new Error('ATELIER_DIRECTIVE_INELIGIBLE: invalid verifying metric (A3 law)');
      }
      cp = { ...cp, stage: 'directed', directive };
      this.saveCheckpoint(cp);
    }

    let html: string;
    if (cp.html && (cp.stage === 'generated' || cp.stage === 'gated' || cp.stage === 'rendered' || cp.stage === 'critiqued')) {
      html = cp.html;
    } else {
      html = await this.options.generator.generateCandidate({ directive: cp.directive!, baseHtml: this.options.baseHtml });
      cp = { ...cp, stage: 'generated', html };
      this.saveCheckpoint(cp);
    }

    const render = await this.options.renderer.renderHtml(html);
    const fitness = evaluateFitness({
      html, renderSucceeded: render.succeeded, runtimeErrors: render.runtimeErrors,
      renderMs: render.renderMs, requiredControls: this.options.requiredControls,
    });
    const gatesGreen = fitness.gates.build && fitness.gates.render && fitness.gates.runtimeErrors && fitness.gates.coverageFloor && fitness.gates.simplicityFloor;
    cp = { ...cp, stage: 'rendered', metrics: fitness.metrics };
    this.saveCheckpoint(cp);

    if (!gatesGreen) {
      return this.finish(cp, { accepted: false, reason: 'gate-failed' }, null, startedAt, fitness.metrics, fitness.gates);
    }

    // Vision ensemble: independent critiques from every eye + consensus grounding probes.
    // Tolerance law (PRD pre-mortem 3): one flaky eye degrades the cycle honestly,
    // never kills it — retry once, then proceed with the eyes that answered.
    const failures: EnsembleFailure[] = [];
    const withRetry = async <T>(op: () => Promise<T>, context: Omit<EnsembleFailure, 'attempts'>): Promise<T | null> => {
      try { return await op(); } catch {
        try { return await op(); } catch {
          failures.push({ ...context, attempts: 2 });
          return null;
        }
      }
    };
    const allCritiques: ElementCritique[] = [];
    const liveEyes: import('./GuiSpec.js').AtelierTransport[] = [];
    for (const eye of this.options.eyes) {
      const critiques = await withRetry(() => eye.critique({ html, specBrief: this.options.specBrief, controls: this.options.requiredControls }),
        { eye: eye.label, stage: 'critique' });
      if (critiques !== null) { liveEyes.push(eye); allCritiques.push(...critiques); }
    }
    let probesPassed = 0;
    const probesTotal = Math.max(1, this.options.requiredControls.length);
    for (const control of this.options.requiredControls) {
      let located = 0;
      for (const eye of liveEyes) {
        const ok = await withRetry(() => eye.probe({ html, control }), { eye: eye.label, stage: 'probe', control });
        if (ok === true) located += 1;
      }
      if (liveEyes.length > 0 && located === liveEyes.length) probesPassed += 1; // consensus of live eyes
    }
    const metrics: AtelierMetrics = { ...fitness.metrics, findability: probesPassed / probesTotal };
    let ensemble: EnsembleVerdict = { critiques: allCritiques, pairwiseWinsIncumbent: null, probesPassed, probesTotal, failures };
    cp = { ...cp, stage: 'critiqued', metrics, ensemble };
    this.saveCheckpoint(cp);

    // Accept law (v3.1): deterministic Pareto improvement admits even on VLM loss;
    // randomized pairwise decides deterministic ties only; VLM is never the sole gate.
    const incumbent = this.options.evolution.getIncumbent();
    let decision: AcceptDecision;
    if (incumbent && paretoImproves(metrics, incumbent.metrics)) {
      decision = { accepted: true, reason: 'deterministic-pareto-improvement' };
    } else if (!incumbent) {
      decision = { accepted: true, reason: 'deterministic-pareto-improvement' };
    } else if (deterministicTie(metrics, incumbent.metrics)) {
      // A critique that throws during the tie-break must not abort the cycle (#1710):
      // the incumbent stays and the report says the tie-break could not run.
      let wins: boolean | null;
      const eye = liveEyes[0];
      try { wins = eye ? await this.pairwise(html, incumbent.html, eye) : null; }
      catch {
        failures.push({ stage: 'pairwise', eye: eye.label, attempts: 1 });
        wins = null;
      }
      decision = wins === null
        ? { accepted: false, reason: 'pairwise-critique-failed' }
        : wins
          ? { accepted: true, reason: 'pairwise-tiebreak' }
          : { accepted: false, reason: 'deterministic-tie-pairwise-loss' };
      ensemble = { ...ensemble, pairwiseWinsIncumbent: wins };
    } else {
      decision = { accepted: false, reason: 'frozen-regression' };
    }
    return this.finish(cp, decision, ensemble, startedAt, metrics, fitness.gates);
  }

  private async pairwise(
    candidateHtml: string,
    incumbentHtml: string,
    eye: import('./GuiSpec.js').AtelierTransport,
  ): Promise<boolean> {
    // Honest pairwise (review critical 3c): BOTH pages critiqued; fewer anchored
    // defects wins. Order still randomized so neither page benefits from
    // position-dependent critique depth.
    const order = Math.random() < 0.5;
    const [firstHtml, secondHtml] = order ? [candidateHtml, incumbentHtml] : [incumbentHtml, candidateHtml];
    const run = async (html: string, label: string) =>
      (await eye.critique({ html, specBrief: `${this.options.specBrief}\nPAIRWISE page ${label}: list every operator-facing defect.`,
        controls: this.options.requiredControls })).filter(c => c.defect.trim().length > 0);
    const first = await run(firstHtml, 'A');
    const second = await run(secondHtml, 'B');
    const candidateDefects = order ? first.length : second.length;
    const incumbentDefects = order ? second.length : first.length;
    return candidateDefects < incumbentDefects;
  }

  private restoreAdmission(cp: Checkpoint, report: CycleReport): void {
    if (!report.decision?.accepted || this.options.evolution.getEntry(cp.cycleId)) return;
    if (!cp.html || !report.metrics || !report.completedAt) throw new Error('ATELIER_REPORT_INVALID: ' + cp.cycleId);
    const entry: LibraryEntry = {
      id: cp.cycleId, html: cp.html, metrics: report.metrics,
      admittedAt: report.completedAt, nicheKey: cp.nicheKey,
    };
    this.options.evolution.admit(entry);
  }

  private finish(cp: Checkpoint, decision: AcceptDecision, ensemble: EnsembleVerdict | null,
    startedAt: string, metrics: AtelierMetrics, gates: CycleReport['gates']): CycleReport {
    let seedsFile: string | null = null;
    if (ensemble && ensemble.critiques.length > 0) {
      seedsFile = this.writeSeeds(cp.cycleId, cp.cycle, ensemble.critiques);
    }
    const bonusObservations = ensemble
      ? ensemble.critiques.filter(c => c.element === '#system').length
      : 0;
    const report: CycleReport = {
      cycle: cp.cycle, nicheKey: cp.nicheKey, directive: cp.directive!,
      gates,
      metrics, ensemble, decision,
      vlmOverrideAdmit: decision.accepted && decision.reason === 'deterministic-pareto-improvement',
      bonusObservations,
      telemetryAdmit: false,
      seedsFile, startedAt, completedAt: (this.options.now?.() ?? new Date()).toISOString(),
    };
    this.saveCheckpoint({ ...cp, stage: 'decided', report, ...(ensemble ? { ensemble } : {}) });
    writeFileAtomicSync(join(this.cyclesDir(), cp.cycleId, 'report.json'), JSON.stringify(report, null, 2));
    this.restoreAdmission(cp, report);
    return report;
  }
}
