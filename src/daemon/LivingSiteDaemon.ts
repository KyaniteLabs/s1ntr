import { SlotManager, type SiteSlot, type SlotVariant, } from "../site/SlotManager.js";
import { EngagementFitness } from "../evolution/EngagementFitness.js";
import { FitnessCombiner } from "../evolution/FitnessCombiner.js";
import { PostHogClient, ENGAGEMENT_EVENTS, ENGAGEMENT_PROPS, } from "../analytics/PostHogClient.js";
import { HTMLWrapper } from "../utils/htmlWrapper.js";
import { MapElites } from "../evolution/MapElites.js";
import { RenderAndScorePipeline } from "../render/RenderAndScorePipeline.js";
import { RalphLoop } from "../core/RalphLoop.js";
import type { LoopOptions } from "../core/LoopConfig.js";
import { Domain } from "../types/domains.js";
import { registerAllGenerators } from "../generators/registerGenerators.js";
import { Logger } from "../utils/Logger.js";
import { randomBytes } from "node:crypto";
import { writeFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
export interface DaemonConfig { assetDir: string; minSampleSize: number; cycleIntervalMs: number; wildcardIntervalDays: number; minVisualScore: number; }
const MAX_CHALLENGER_ITERATIONS = 5;
export const DEFAULT_DAEMON_CONFIG: DaemonConfig = {
	assetDir: process.env.SINTER_SITE_ASSET_DIR ?? join(homedir(), ".sinter", "site-assets"),
	minSampleSize: 200,
	cycleIntervalMs: 21_600_000, // 6 hours
	wildcardIntervalDays: 7,
	minVisualScore: 0.65,
};
const AESTHETIC_TIE_EPSILON = 0.02;
export type ChallengerDecisionBasis = "aesthetic-fitness-delta" | "engagement-tiebreak";
export class LivingSiteDaemon {
	private readonly engagement = new EngagementFitness();
	private readonly slotGrids = new Map<string, MapElites>();
	private generatorsRegistered = false;
	constructor(
		private readonly slotManager: SlotManager, private readonly posthog: PostHogClient, private readonly config: DaemonConfig = DEFAULT_DAEMON_CONFIG,
	) {}
	private async ensureGenerators(): Promise<void> {
		if (this.generatorsRegistered) return;
		await registerAllGenerators();
		this.generatorsRegistered = true;
		Logger.info("LivingSiteDaemon", "Generators registered");
	}
	generatorAttemptLimit(slotId?: string): number {
		if (slotId) { return this.slotManager.getSlot(slotId) ? MAX_CHALLENGER_ITERATIONS : 0; }
		return this.slotManager.getAllSlots().length * MAX_CHALLENGER_ITERATIONS;
	}
	async runCycle(dryRun = false, slotId?: string): Promise<void> {
		if (!this.posthog.isConfigured()) {
			Logger.warn("LivingSiteDaemon", "PostHog not configured (requires SINTER_TELEMETRY_OPT_IN=1 plus LIMINAL_POSTHOG_KEY and LIMINAL_POSTHOG_HOST), skipping cycle");
			return;
		}
		const allSlots = this.slotManager.getAllSlots();
		const slots = slotId ? allSlots.filter((s) => s.id === slotId) : allSlots;
		if (slotId && slots.length === 0) {
			Logger.warn("LivingSiteDaemon", `Requested slot "${slotId}" not found, skipping cycle`);
			return;
		}
		for (const slot of slots) {
			if (slot.challenger) { await this.evaluateChallenger(slot, dryRun); }
			if (this.slotManager.needsChallenger(slot.id)) { await this.generateAndDeployChallenger(slot, dryRun); }
		}
		if (!dryRun) { await this.slotManager.save(); }
	}
	async evaluateChallenger(slot: SiteSlot, dryRun: boolean): Promise<void> {
		if (!slot.challenger) return;
		const [activeResult, challengerResult] = await Promise.all([this.posthog.getVariantEngagementMetrics(slot.active.experimentId), this.posthog.getVariantEngagementMetrics(slot.challenger.experimentId),]);
		if (
			!activeResult || !challengerResult || activeResult.visitors < this.config.minSampleSize || challengerResult.visitors < this.config.minSampleSize
		) {
			this.posthog.trackEvent("liminal_challenger_waiting_for_samples", {
				slotId: slot.id,
				challengerExperimentId: slot.challenger.experimentId,
				activeExperimentId: slot.active.experimentId,
				activeVisitors: activeResult?.visitors ?? 0,
				challengerVisitors: challengerResult?.visitors ?? 0,
				minSampleSize: this.config.minSampleSize,
				dryRun,
			});
			return;
		}
		const activeAesthetic = slot.active.fitness;
		const challengerAesthetic = slot.challenger.fitness;
		const aestheticDelta = challengerAesthetic - activeAesthetic;
		const activeScore = this.engagement.score(activeResult.metrics);
		const challengerScore = this.engagement.score(challengerResult.metrics);
		const decisionBasis: ChallengerDecisionBasis =
			Math.abs(aestheticDelta) > AESTHETIC_TIE_EPSILON ? "aesthetic-fitness-delta" : "engagement-tiebreak";
		const challengerWins = decisionBasis === "aesthetic-fitness-delta" ? aestheticDelta > 0 : challengerScore > activeScore;
		const decisionLabel = { decisionBasis, aestheticDelta, confidenceControlled: false as const };
		this.posthog.trackEvent("liminal_challenger_evaluated", {
			slotId: slot.id,
			challengerExperimentId: slot.challenger.experimentId,
			activeExperimentId: slot.active.experimentId,
			activeAesthetic,
			challengerAesthetic,
			activeScore,
			challengerScore,
			...decisionLabel,
			dryRun,
		});
		if (challengerWins) {
			if (!dryRun) { this.slotManager.promoteChallenger(slot.id); }
			this.posthog.trackEvent("liminal_challenger_promoted", { slotId: slot.id, challengerExperimentId: challengerResult.variantId, activeExperimentId: activeResult.variantId, activeScore, challengerScore, ...decisionLabel, dryRun, });
			Logger.info(
				"LivingSiteDaemon",
				`Promoted challenger for slot ${slot.id} (basis=${decisionBasis}, not confidence-controlled)`,
			);
			return;
		}
		if (!dryRun) { this.slotManager.clearChallenger(slot.id); }
		this.posthog.trackEvent("liminal_challenger_rejected", { slotId: slot.id, challengerExperimentId: challengerResult.variantId, activeExperimentId: activeResult.variantId, activeScore, challengerScore, ...decisionLabel, dryRun, });
		Logger.info("LivingSiteDaemon", `Rejected challenger for slot ${slot.id}`);
	}
	async generateAndDeployChallenger(
		slot: SiteSlot, dryRun: boolean,
	): Promise<void> {
		await this.ensureGenerators();
		const hash = randomBytes(6).toString("hex");
		const filename = `${slot.id}-${hash}.html`;
		const htmlPath = join(this.config.assetDir, filename);
		const experimentId = `sinter-${slot.id}-${hash}`;
		const isWildcard = this.isWildcardDay();
		const prompt = this.buildCreativePrompt(slot, isWildcard);
		const loopResult = await RalphLoop.run(prompt, this.buildRalphLoopOptions(slot),);
		const code = loopResult.code;
		const model = loopResult.model ?? "unknown";
		if (!code || code.trim().length < 20) {
			Logger.error(
				"LivingSiteDaemon",
				`Generation produced insufficient output (${code?.length ?? 0} chars), skipping`,
			);
			return;
		}
		const detectedDomain = HTMLWrapper.detectDomain(code);
		const renderScore = await this.scoreVariantForDeploy(code, detectedDomain);
		if (!this.passesVisualDeployGate(renderScore)) {
			this.posthog.trackEvent("liminal_variant_rejected", {
				slotId: slot.id,
				variantHash: hash,
				reason: renderScore.success ? "visual_score_below_threshold" : "render_failed",
				visualScore: renderScore.score,
				minVisualScore: this.config.minVisualScore,
				error: renderScore.error,
				dryRun,
			});
			Logger.warn(
				"LivingSiteDaemon",
				`Rejected challenger for ${slot.id}: visual score ${renderScore.score.toFixed(2)} below ${this.config.minVisualScore.toFixed(2)}`,
			);
			return;
		}
		const html = this.injectVariantEngagementTracking(HTMLWrapper.wrap(code, { analytics: true }), slot, experimentId,);
		if (!dryRun) {
			await mkdir(this.config.assetDir, { recursive: true });
			await writeFile(htmlPath, html, "utf-8");
		}
		const variant: SlotVariant = {
			htmlPath,
			experimentId,
			fitness: renderScore.score,
			deployedAt: new Date().toISOString(),
			model,
			domain:
				detectedDomain === "p5" ? Domain.P5 : detectedDomain === "three" ? Domain.THREE : detectedDomain === "shader" ? Domain.SHADER : Domain.P5,
		};
		this.slotManager.setChallenger(slot.id, variant);
		this.posthog.trackEvent("liminal_variant_generated", {
			slotId: slot.id,
			variantHash: hash,
			experimentId: variant.experimentId,
			model,
			codeLength: code.length,
			visualScore: renderScore.score,
			minVisualScore: this.config.minVisualScore,
			dryRun,
		});
		Logger.info(
			"LivingSiteDaemon",
			`Generated challenger for ${slot.id}: ${filename} (${code.length} chars, model: ${model})`,
		);
	}
	injectVariantEngagementTracking(html: string, slot: SiteSlot, variantId: string): string {
		const payload = JSON.stringify({ [ENGAGEMENT_PROPS.slotId]: slot.id, [ENGAGEMENT_PROPS.page]: slot.page, [ENGAGEMENT_PROPS.variantId]: variantId, });
		const script = `<script>
(function(){
  var base = ${payload};
  var started = Date.now();
  var maxScroll = 0;
  function depth(){
    var doc = document.documentElement;
    var body = document.body || doc;
    var scrollTop = window.scrollY || doc.scrollTop || body.scrollTop || 0;
    var max = Math.max(1, (doc.scrollHeight || body.scrollHeight || 1) - window.innerHeight);
    return Math.max(0, Math.min(1, scrollTop / max));
  }
  function capture(event, extra){
    if (!window.posthog || typeof window.posthog.capture !== 'function') return;
    window.posthog.capture(event, Object.assign({}, base, extra || {}));
  }
  window.addEventListener('scroll', function(){ maxScroll = Math.max(maxScroll, depth()); }, { passive: true });
  document.addEventListener('click', function(){ capture('${ENGAGEMENT_EVENTS.interaction}', { ${ENGAGEMENT_PROPS.scrollDepth}: maxScroll }); }, { passive: true });
  window.addEventListener('load', function(){ capture('${ENGAGEMENT_EVENTS.view}', { ${ENGAGEMENT_PROPS.scrollDepth}: maxScroll }); });
  window.addEventListener('pagehide', function(){
    var dwell = Math.max(0, Math.round((Date.now() - started) / 1000));
    var event = dwell < 10 ? '${ENGAGEMENT_EVENTS.bounce}' : '${ENGAGEMENT_EVENTS.view}';
    capture(event, { ${ENGAGEMENT_PROPS.dwellSeconds}: dwell, ${ENGAGEMENT_PROPS.scrollDepth}: maxScroll });
  });
})();
</script>`;
		return html.includes("</body>")
			? html.replace("</body>", `${script}\n</body>`)
			: `${html}\n${script}`;
	}
	buildCreativePrompt(slot: SiteSlot, wildcard: boolean): string {
		const noveltyBrief = wildcard
			? "This is a controlled wildcard: introduce one memorable visual surprise. Do not abandon the KyaniteLabs brand system."
			: "Create a refined, brand-consistent visual that feels intentional rather than decorative.";
		return [
			"Generate one production-quality creative-coded website visual for KyaniteLabs.",
			`Slot: ${slot.id}`,
			`Page: ${slot.page}`,
			`Target creative domain: ${slot.domains[0]}`,
			"Brand: KyaniteLabs is an operator lab for verifiable AI tools, implementation help, creative coding, and agent-system field notes.",
			"Taste direction: premium technical, calm but alive, more declassified instrument panel than generic SaaS confetti.",
			"Palette: deep ink background, kyanite blue highlights, cool cyan glows, restrained violet accents, warm off-white text contrast.",
			"Motion: slow, precise, legible, ambient; use generative movement that suggests signal, proof, traces, constellations, instrumentation, or evolving systems.",
			"Composition: leave breathing room for real website copy; avoid covering text; make it work as a section accent or background layer.",
			"Quality bar: avoid generic AI art, rainbow particles, noisy blobs, random bouncing balls, over-saturated gradients, cheap neon, and template-looking hero effects.",
			"Technical constraints: browser-smooth, self-contained, no external assets, no network requests, no eval/new Function, no console spam.",
			noveltyBrief,
			"Return only valid creative code for the selected domain.",
		].join("\n");
	}
	buildRalphLoopOptions(slot: SiteSlot): LoopOptions {
		return {
			maxIterations: MAX_CHALLENGER_ITERATIONS,
			minQualityScore: 0.78,
			collabDomain: slot.domains[0],
			evaluationCriteria: ["aesthetic", "technical", "novelty", "emergence", "interestingness",],
			useRenderScoring: true,
			renderScoringOptions: { scoreVisual: true, scoreAudio: false, timeout: 30_000, },
			useAestheticGuardrails: true,
			useHumanPerceptionGuardrails: true,
			useEvolution: true,
			tolerateErrors: false,
			project: "kyanitelabs-living-site",
		};
	}
	async scoreVariantForDeploy(
		code: string, detectedDomain: ReturnType<typeof HTMLWrapper.detectDomain>,
	): Promise<{ success: boolean; score: number; error?: string }> {
		const pipeline = new RenderAndScorePipeline({ scoreVisual: true, scoreAudio: false, timeout: 30_000, });
		try {
			const domainHint = detectedDomain === "three" ? "three" : detectedDomain === "shader" ? "glsl" : "p5";
			return await pipeline.process(code, domainHint);
		} catch (error) { return { success: false, score: 0, error: error instanceof Error ? error.message : String(error), }; } finally {
			await pipeline.close();
		}
	}
	passesVisualDeployGate(result: { success: boolean; score: number }): boolean { return result.success && result.score >= this.config.minVisualScore; }
	isWildcardDay(lastWildcardDate?: string): boolean {
		if (!lastWildcardDate) return true;
		const last = new Date(lastWildcardDate);
		const now = new Date();
		const daysSince = (now.getTime() - last.getTime()) / (1000 * 60 * 60 * 24);
		return daysSince >= this.config.wildcardIntervalDays;
	}
	getGridForSlot(slotId: string, dims: number[] = [10, 10]): MapElites {
		let grid = this.slotGrids.get(slotId);
		if (!grid) {
			grid = new MapElites(dims);
			this.slotGrids.set(slotId, grid);
		}
		return grid;
	}
	createFitnessCombiner(wildcard = false): FitnessCombiner {
		if (wildcard) { return new FitnessCombiner({ novelty: 0.5, quality: 0.2, technical: 0.1, diversity: 0.1, engagement: 0.1, }); }
		return new FitnessCombiner();
	}
}
