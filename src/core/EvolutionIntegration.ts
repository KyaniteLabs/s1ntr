import { MapElites } from "../evolution/MapElites.js";
import { NoveltyArchive } from "../evolution/NoveltyArchive.js";
import { extractBehavior } from "../evolution/BehaviorVectors.js";
import { AestheticModel } from "../evolution/AestheticModel.js";
import { ContextAccumulation } from "./ContextAccumulation.js";
import type { NormalizedLoopOptions } from "./LoopConfig.js";
import { validateExplorationDecisionAdmission, type ExplorationDecisionAdmission } from "../evolution/ExplorationDecisionAdmission.js";
export interface EvolutionUpdateResult { noveltyScore: number; hints: string; }
export class EvolutionIntegration {
	constructor(
		private options: NormalizedLoopOptions, private aestheticModel: AestheticModel | null,
	) {}
	update(
		iteration: number, code: string, _evaluationScore: number, prompt: string, scoreIsHonest: boolean = true, rewardAdmission?: ExplorationDecisionAdmission,
	): EvolutionUpdateResult {
		let noveltyScore = 0;
		let hints = "";
		const mapElites = this.options._mapElites as MapElites | undefined;
		const archive = this.options._noveltyArchive as NoveltyArchive | undefined;
		const behavior = extractBehavior(code, this.options.collabDomain);
		const domain = this.options.collabDomain || "p5";
		let rewardScore: number | undefined;
		if (rewardAdmission && scoreIsHonest) {
			validateExplorationDecisionAdmission(rewardAdmission, {
				purpose: "evolution-reward", artifactId: `iteration-${iteration}`,
				role: "generator", domain,
			});
			rewardScore = rewardAdmission.criterionScore;
		}
		if (archive) {
			noveltyScore = archive.noveltyScore(behavior);
			archive.add(behavior);
		}
		if (!this.options.useMapElites) { return { noveltyScore, hints }; }
		if (mapElites) {
			if (rewardAdmission && rewardScore !== undefined) {
				mapElites.insertAdmitted(`iteration-${iteration}`, behavior, rewardAdmission);
			}
			const coverage = mapElites.coverage();
			if (coverage < 0.3 && iteration > 1) {
				if (coverage > 0) {
					ContextAccumulation.save({
						iteration: iteration + 0.1,
						prompt,
						usedPrompt: "",
						code: "",
						evaluation: {
							score: 0,
							issues: [],
							mapElitesCoverage: coverage,
							mapElitesDiversityHint: `Low MAP-Elites coverage (${(coverage * 100).toFixed(0)}%). Consider exploring diverse behaviors.`,
						},
						timestamp: new Date().toISOString(),
						maxIterations: this.options.maxIterations,
					});
				}
			}
		}
		if (this.aestheticModel) {
			const predictedQuality = this.aestheticModel.predict(behavior, { domain, });
			if (rewardScore !== undefined) { this.aestheticModel.update([ { behavior, rating: rewardScore * 5, domain }, ]); }
			if (predictedQuality < 0.3 && iteration > 1) {
				hints =
					"\n\n---\nAesthetic model hint: This behavior region has produced low-quality outputs in the past. Try a significantly different approach.";
			} else if (predictedQuality > 0.7) { hints = "\n\n---\nAesthetic model hint: This behavior region tends to produce high-quality outputs. Lean into this direction."; }
		}
		return { noveltyScore, hints };
	}
}
