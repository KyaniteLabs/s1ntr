export const TASK_AXES = ['coverage', 'latencyToFirstSignal', 'errorVisibility', 'findability'] as const;
export type TaskAxis = (typeof TASK_AXES)[number];
export interface TaskMetrics { readonly coverage: number; readonly latencyToFirstSignal: number; readonly errorVisibility: number; readonly findability: number; }
export interface AtelierMetrics extends TaskMetrics { readonly renderMs: number; readonly runtimeErrors: number; }
export interface MutationDirective {
  readonly id: string;
  readonly nicheKey: string;
  readonly hypothesis: string;
  readonly verifyingMetric: TaskAxis | 'runtimeErrors';
  readonly boundedEdit: string;
  readonly authoredBy: string;
  readonly createdAt: string;
}
export interface ElementCritique { readonly element: string; readonly defect: string; readonly mechanicalFix: string; readonly vendor: string; }
export interface EnsembleVerdict {
  readonly critiques: readonly ElementCritique[];
  readonly pairwiseWinsIncumbent: boolean | null;
  readonly probesPassed: number;
  readonly probesTotal: number;
}
export type AcceptDecision =
  | { readonly accepted: true; readonly reason: 'deterministic-pareto-improvement' | 'pairwise-tiebreak' }
  | { readonly accepted: false; readonly reason: 'gate-failed' | 'frozen-regression' | 'deterministic-tie-pairwise-loss' | 'pairwise-critique-failed' };
export interface CycleReport {
  readonly cycle: number;
  readonly nicheKey: string;
  readonly directive: MutationDirective;
  readonly gates: { readonly build: boolean; readonly render: boolean; readonly runtimeErrors: boolean; readonly coverageFloor: boolean; readonly simplicityFloor: boolean };
  readonly metrics: AtelierMetrics | null;
  readonly ensemble: EnsembleVerdict | null;
  readonly decision: AcceptDecision | null;
  readonly vlmOverrideAdmit: boolean;
  readonly telemetryAdmit: boolean;
  readonly bonusObservations: number;
  readonly seedsFile: string | null;
  readonly startedAt: string;
  readonly completedAt: string | null;
}
export interface AtelierTransport {
  readonly label: string;
  authorDirective(input: { nicheKey: string; incumbents: string[]; librarySummaries: string[] }): Promise<MutationDirective>;
  generateCandidate(input: { directive: MutationDirective; baseHtml: string }): Promise<string>;
  critique(input: { html: string; specBrief: string; controls: readonly string[] }): Promise<ElementCritique[]>;
  probe(input: { html: string; control: string }): Promise<boolean>;
}
