import { LivingSiteDaemon, DEFAULT_DAEMON_CONFIG, } from "../daemon/LivingSiteDaemon.js";
import { SlotManager, type SiteSlot } from "../site/SlotManager.js";
import { PostHogClient } from "../analytics/PostHogClient.js";
import { Logger } from "../utils/Logger.js";
import { Domain } from "../types/domains.js";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
export interface SiteEvolveOptions { once?: boolean; dryRun?: boolean; slot?: string; interval?: number; }
export interface SiteSeedOptions { count?: number; stateDir?: string; }
const DEFAULT_STATE_DIR = join(homedir(), ".sinter", "site");
const STARTER_SLOTS: SiteSlot[] = [
	{
		id: "home-hero",
		page: "/",
		domains: [Domain.P5, Domain.THREE, Domain.GLSL],
		active: { htmlPath: "", experimentId: "sinter-home-hero-seed", fitness: 0, deployedAt: new Date(0).toISOString(), model: "seed", domain: Domain.P5, },
		challenger: null,
	},
	{
		id: "home-about",
		page: "/",
		domains: [Domain.P5, Domain.GLSL],
		active: { htmlPath: "", experimentId: "sinter-home-about-seed", fitness: 0, deployedAt: new Date(0).toISOString(), model: "seed", domain: Domain.P5, },
		challenger: null,
	},
	{
		id: "tools-hero",
		page: "/tools",
		domains: [Domain.THREE, Domain.GLSL, Domain.P5],
		active: { htmlPath: "", experimentId: "sinter-tools-hero-seed", fitness: 0, deployedAt: new Date(0).toISOString(), model: "seed", domain: Domain.THREE, },
		challenger: null,
	},
];
export async function runSiteSeed(options: SiteSeedOptions = {}): Promise<void> {
	const stateDir = options.stateDir ?? DEFAULT_STATE_DIR;
	const statePath = join(stateDir, "slots.json");
	const count = Math.max(1, Math.min(options.count ?? 3, STARTER_SLOTS.length));
	const slotManager = new SlotManager(statePath);
	await slotManager.load();
	const existing = slotManager.getAllSlots();
	const existingIds = new Set(existing.map((s) => s.id));
	let seeded = 0;
	for (const template of STARTER_SLOTS.slice(0, count)) {
		if (existingIds.has(template.id)) {
			console.log(`Slot "${template.id}" already exists — skipping`); // eslint-disable-line no-console -- CLI output
			continue;
		}
		slotManager.setSlot(template);
		seeded++;
		console.log(`Seeded slot "${template.id}" (${template.page}, domain: ${template.domains[0]})`); // eslint-disable-line no-console -- CLI output
	}
	if (seeded > 0) {
		await slotManager.save();
		console.log(`Seeded ${seeded} slot(s) → ${statePath}`); // eslint-disable-line no-console -- CLI output
	} else {
		console.log(`All ${count} requested slot(s) already exist — nothing to seed (${statePath})`); // eslint-disable-line no-console -- CLI output
	}
}
export function startSiteEvolveLoop(
	tick: () => Promise<void>, intervalMs: number,
): { stop: () => void } {
	let running = false;
	const timer = setInterval(() => {
		if (running) {
			Logger.info("SiteCommand", "Previous cycle still running, skipping this tick",);
			return;
		}
		running = true;
		void tick().finally(() => { running = false; });
	}, intervalMs);
	return { stop: () => clearInterval(timer), };
}
async function runGovernedCycle(
	daemon: LivingSiteDaemon, dryRun: boolean | undefined, slotId?: string,
): Promise<void> {
  const { runProductionCliCycleEffect } = await import("./LiminalProductionProviderEffect.js");
  await runProductionCliCycleEffect({
    idempotencyKey: `production-site-evolve:${randomUUID()}`,
    binding: { surface: "site-evolve", dryRun: dryRun === true, ...(slotId ? { slot: slotId } : {}) },
    maxGeneratorAttempts: daemon.generatorAttemptLimit(slotId),
    effect: async () => { await daemon.runCycle(dryRun, slotId); return { completed: true }; },
  });
}
export async function runSiteEvolve(
	options: SiteEvolveOptions = {},
): Promise<void> {
	const statePath = join(DEFAULT_STATE_DIR, "slots.json");
	const config = { ...DEFAULT_DAEMON_CONFIG };
	if (options.interval) { config.cycleIntervalMs = options.interval; }
	const assetDirOverride = process.env.SINTER_SITE_ASSET_DIR ?? process.env.LIMINAL_SITE_ASSET_DIR;
	if (assetDirOverride) config.assetDir = assetDirOverride;
	const slotManager = new SlotManager(statePath);
	const posthog = new PostHogClient();
	const daemon = new LivingSiteDaemon(slotManager, posthog, config);
	await slotManager.load();
	if (options.once) {
		Logger.info("SiteCommand", "Running single evolution cycle");
		await runGovernedCycle(daemon, options.dryRun, options.slot);
		await posthog.shutdown();
		return;
	}
	Logger.info(
		"SiteCommand",
		`Starting continuous evolution (interval: ${config.cycleIntervalMs}ms)`,
	);
	const run = async () => {
		try {
			await runGovernedCycle(daemon, options.dryRun, options.slot);
		} catch (err) { Logger.error("SiteCommand", "Cycle failed:", err); }
	};
	await run();
	const loop = startSiteEvolveLoop(run, config.cycleIntervalMs);
	await new Promise<void>((resolve) => {
		let shuttingDown = false;
		const shutdown = () => {
			if (shuttingDown) return;
			shuttingDown = true;
			process.off("SIGINT", shutdown);
			process.off("SIGTERM", shutdown);
			Logger.info("SiteCommand", "Shutting down...");
			loop.stop();
			void posthog.shutdown().finally(() => resolve());
		};
		process.on("SIGINT", shutdown);
		process.on("SIGTERM", shutdown);
	});
}
