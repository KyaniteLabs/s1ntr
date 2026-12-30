import { PostHog } from "posthog-node";
import { Logger } from "../utils/Logger.js";
import type { EngagementMetrics } from "../evolution/EngagementFitness.js";
const ENV_KEY = "LIMINAL_POSTHOG_KEY";
const ENV_HOST = "LIMINAL_POSTHOG_HOST";
const ENV_PERSONAL_API_KEY = "LIMINAL_POSTHOG_PERSONAL_API_KEY";
const ENV_PROJECT_ID = "LIMINAL_POSTHOG_PROJECT_ID";
const ENV_API_HOST = "LIMINAL_POSTHOG_API_HOST";
const ENV_OPT_IN = "SINTER_TELEMETRY_OPT_IN";
const ENV_OPT_IN_LEGACY = "LIMINAL_TELEMETRY_OPT_IN";
function telemetryOptedIn(): boolean {
	const raw = process.env[ENV_OPT_IN] ?? process.env[ENV_OPT_IN_LEGACY] ?? "";
	return raw === "1" || raw.toLowerCase() === "true";
}
export const ENGAGEMENT_EVENTS = { view: "liminal_slot_view", interaction: "liminal_slot_interaction", bounce: "liminal_slot_bounce", } as const;
export const ENGAGEMENT_PROPS = { slotId: "liminal_slot_id", page: "liminal_page", variantId: "liminal_variant_id", dwellSeconds: "liminal_dwell_seconds", scrollDepth: "liminal_scroll_depth", } as const;
export interface PostHogEventProperties { [key: string]: string | number | boolean | null | undefined; }
export interface VariantEngagementResult { variantId: string; visitors: number; metrics: EngagementMetrics; }
export class PostHogClient {
	private client: PostHog | null = null;
	private readonly apiKey: string;
	private readonly host: string;
	private readonly personalApiKey: string;
	private readonly projectId: string;
	private readonly apiHost: string;
	constructor() {
		const optedIn = telemetryOptedIn();
		this.apiKey = optedIn ? (process.env[ENV_KEY] ?? "") : "";
		this.host = process.env[ENV_HOST] ?? "";
		this.personalApiKey = optedIn ? (process.env[ENV_PERSONAL_API_KEY] ?? "") : "";
		this.projectId = optedIn ? (process.env[ENV_PROJECT_ID] ?? "") : "";
		this.apiHost = process.env[ENV_API_HOST] ?? "";
		if (this.apiKey && this.host) { this.client = new PostHog(this.apiKey, { host: this.host, }); }
	}
	isConfigured(): boolean { return this.client !== null; }
	getApiKey(): string { return this.apiKey; }
	getHost(): string { return this.host; }
	trackEvent(event: string, properties?: PostHogEventProperties): void {
		if (!this.client) return;
		try {
			this.client.capture({ distinctId: "sinter-daemon", event, properties: { source: "sinter-server", ...properties, }, });
		} catch (err) { Logger.warn("PostHogClient", "Failed to track event:", err); }
	}
	async getVariantEngagementMetrics(variantId: string): Promise<VariantEngagementResult | null> {
		if (!this.personalApiKey || !this.projectId || !this.apiHost) return null;
		try {
			const url = `${this.apiHost.replace(/\/+$/, "")}/api/projects/${encodeURIComponent(this.projectId)}/query/`;
			const response = await fetch(url, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${this.personalApiKey}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ query: { kind: "HogQLQuery", query: this.buildVariantEngagementQuery(), values: { variantId }, }, }),
				signal: AbortSignal.timeout(10_000),
			});
			if (!response.ok) {
				await response.body?.cancel?.().catch(() => undefined);
				Logger.warn("PostHogClient", `Engagement query failed with status ${response.status}`);
				return null;
			}
			const payload = (await response.json()) as { results?: unknown[][] };
			const row = payload.results?.[0];
			if (!row) return null;
			const cells = [0, 1, 2, 3, 4].map((i) => this.toNumber(row[i]));
			if (cells.some((v) => v === null)) {
				Logger.warn("PostHogClient", `Engagement row for ${variantId} has missing or non-numeric values; treating as unavailable`);
				return null;
			}
			const [visitors, dwellRate, scrollDepth, interactionRate, retentionScore] = cells as number[];
			return { variantId, visitors, metrics: { dwellRate, scrollDepth, interactionRate, retentionScore }, };
		} catch (err) {
			Logger.warn("PostHogClient", "Failed to fetch engagement metrics:", err);
			return null;
		}
	}
	buildVariantEngagementQuery(): string {
		return `
SELECT
	uniq(distinct_id) AS visitors,
	avg(if(toFloat(properties.${ENGAGEMENT_PROPS.dwellSeconds}) >= 10, 1, 0)) AS dwell_rate,
	avg(least(greatest(toFloat(properties.${ENGAGEMENT_PROPS.scrollDepth}), 0), 1)) AS scroll_depth,
	avg(if(event = '${ENGAGEMENT_EVENTS.interaction}', 1, 0)) AS interaction_rate,
	avg(if(event = '${ENGAGEMENT_EVENTS.bounce}', 0, 1)) AS retention_score
FROM events
WHERE properties.${ENGAGEMENT_PROPS.variantId} = {variantId}
	AND event IN ('${ENGAGEMENT_EVENTS.view}', '${ENGAGEMENT_EVENTS.interaction}', '${ENGAGEMENT_EVENTS.bounce}')
`;
	}
	private toNumber(value: unknown): number | null {
		if (typeof value === "number") return Number.isFinite(value) ? value : null;
		if (typeof value === "string" && value.trim() !== "") {
			const numberValue = Number(value);
			return Number.isFinite(numberValue) ? numberValue : null;
		}
		return null;
	}
	async shutdown(): Promise<void> {
		if (!this.client) return;
		try {
			await this.client.shutdown();
		} catch (err) { Logger.warn("PostHogClient", "Failed to shutdown:", err); }
	}
}
