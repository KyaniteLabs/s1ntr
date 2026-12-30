import type { ProjectDNA } from '../scavenger/types.js';
import { AB_TEST_RESULTS, DOMAIN_ROUTING_DATA, DOMAIN_KEYWORDS, OVERALL_FITNESS, getOptimalModelBandit, } from '../routing/RoutingData.js';
import type { DomainType, ModelChoice, } from '../routing/RoutingData.js';
export interface GeneratorResult { code: string; thinking?: string; recoveredFromThinking?: boolean; provider?: string; model?: string; activeAdaptationIds?: string[]; }
export interface GeneratorEntry {
  name: string;
  canHandle: (prompt: string) => number;
  generate: (prompt: string, params?: Record<string, unknown>) => | GeneratorResult | Promise<GeneratorResult> | string | Promise<string>;
}
export interface RoutingDecision { model: ModelChoice; reason: string; confidence: number; localFitness: number; cloudFitness: number; domain?: DomainType; }
export interface RoutingConfig { preferLocal?: boolean; fallbackToHybrid?: boolean; minConfidence?: number; }
export interface DynamicDomainConfig {
  name: string;
  keywords: string[];
  confidence: number;
  generate: (prompt: string, context?: Record<string, unknown>) => string | Promise<string>;
  language?: string;
}
class GeneratorRegistryClass {
  private entries: GeneratorEntry[] = [];
  private dynamicDomains: Map<string, GeneratorEntry> = new Map();
  private dynamicKeywords: Map<string, string[]> = new Map();
  private dnaRegistry: Map<string, ProjectDNA> = new Map();
  private routingConfig: RoutingConfig = { preferLocal: true, fallbackToHybrid: false, minConfidence: 0.5 };
  registerDNA(dna: ProjectDNA): void { this.dnaRegistry.set(dna.domain, dna); }
  getDNA(domain: string): ProjectDNA | undefined { return this.dnaRegistry.get(domain); }
  getAllDNA(): Map<string, ProjectDNA> { return new Map(this.dnaRegistry); }
  register(entry: GeneratorEntry): void { this.entries.push(entry); }
  registerDomain(config: DynamicDomainConfig): void {
    if (this.dynamicDomains.has(config.name)) {
      throw new Error(`Domain '${config.name}' is already registered`);
    }
    this.dynamicKeywords.set(config.name, config.keywords);
    const keywordsLower = config.keywords.map(k => k.toLowerCase());
    const canHandle = (prompt: string): number => {
      const promptLower = prompt.toLowerCase();
      for (const keyword of keywordsLower) {
        if (promptLower.includes(keyword)) { return config.confidence; }
      }
      return 0;
    };
    const generate = async (
      prompt: string, params?: Record<string, unknown>,
    ): Promise<string> => {
      const result = await config.generate(prompt, params);
      if (typeof result === 'object' && result !== null && 'code' in result) { return (result as { code: string }).code; }
      return result as string;
    };
    const entry: GeneratorEntry = { name: config.name, canHandle, generate, };
    this.entries.push(entry);
    this.dynamicDomains.set(config.name, entry);
  }
  unregisterDomain(name: string): boolean {
    const entry = this.dynamicDomains.get(name);
    if (!entry) { return false; }
    const index = this.entries.indexOf(entry);
    if (index !== -1) { this.entries.splice(index, 1); }
    this.dynamicDomains.delete(name);
    this.dynamicKeywords.delete(name);
    return true;
  }
  hasDomain(name: string): boolean { return this.entries.some(entry => entry.name === name); }
  getDynamicKeywords(): Map<string, string[]> { return new Map(this.dynamicKeywords); }
  getKeywordsForDomain(name: string): string[] | undefined { return this.dynamicKeywords.get(name); }
  getDynamicDomains(): string[] { return Array.from(this.dynamicDomains.keys()); }
  dispatch(prompt: string): { entry: GeneratorEntry; confidence: number } | null {
    let best: { entry: GeneratorEntry; confidence: number } | null = null;
    for (const entry of this.entries) {
      const confidence = entry.canHandle(prompt);
      if (confidence > 0 && (!best || confidence > best.confidence)) { best = { entry, confidence }; }
    }
    return best;
  }
  setRoutingConfig(config: RoutingConfig): void { this.routingConfig = { ...this.routingConfig, ...config }; }
  route(
    domain: DomainType, complexity?: 'simple' | 'medium' | 'complex',
  ): RoutingDecision {
    const { preferLocal, fallbackToHybrid, minConfidence } = this.routingConfig;
    const routingData = DOMAIN_ROUTING_DATA[domain];
    const abResults = AB_TEST_RESULTS[domain];
    if (!routingData || !abResults) {
      return {
        model: preferLocal ? 'local' : 'cloud',
        reason: `Dynamic domain '${domain}' - using ${preferLocal ? 'local' : 'cloud'} model (no A/B test data)`,
        confidence: 0.6,
        localFitness: OVERALL_FITNESS.local,
        cloudFitness: OVERALL_FITNESS.cloud,
        domain,
      };
    }
    const { local, cloud } = abResults;
    const maxFitness = Math.max(local, cloud);
    const pctDiff = maxFitness > 0 ? Math.abs(local - cloud) / maxFitness : 0;
    let optimalModel: ModelChoice = routingData.optimalModel;
    let confidence = routingData.confidence;
    if (preferLocal && pctDiff < 0.05 && optimalModel === 'cloud') {
      optimalModel = 'local';
      confidence = Math.max(0.6, confidence - 0.15);
    }
    let learnedNote = '';
    if (process.env.LIMINAL_ROUTING_BANDIT === '1') {
      const learned = getOptimalModelBandit(domain);
      if (learned) {
        if (learned !== optimalModel) learnedNote = ` [bandit overrides static ${optimalModel}]`;
        optimalModel = learned;
        confidence = Math.max(confidence, 0.7);
      }
    }
    if (fallbackToHybrid && complexity === 'complex' && confidence < (minConfidence ?? 0.5)) {
      optimalModel = 'hybrid';
      confidence = 0.65;
    }
    const modelNames: Record<ModelChoice, string> = { local: 'Local Qwen 3.5-4B', cloud: 'Cloud Minimax', hybrid: 'Hybrid (Local + Cloud)', };
    const domainDisplayName = domain === 'ascii' ? 'ASCII' : domain.charAt(0).toUpperCase() + domain.slice(1);
    const domainName = `${domainDisplayName} domain`;
    let reason: string;
    if (optimalModel === 'local') {
      reason = `${domainName} - ${modelNames.local} wins (${local.toFixed(3)} vs ${cloud.toFixed(3)}, ${routingData.advantage})`;
    } else if (optimalModel === 'cloud') {
      reason = `${domainName} - ${modelNames.cloud} superior (${cloud.toFixed(3)} vs ${local.toFixed(3)}, ${routingData.advantage})`;
    } else {
      reason = `${domainName} - ${modelNames.hybrid} for complex task`;
    }
    return { model: optimalModel, reason: reason + learnedNote, confidence, localFitness: local, cloudFitness: cloud, domain };
  }
  routeByPrompt(prompt: string): RoutingDecision {
    const detectedDomain = this.detectDomain(prompt);
    if (detectedDomain) { return this.route(detectedDomain); }
    const { preferLocal } = this.routingConfig;
    return {
      model: preferLocal ? 'local' : 'cloud',
      reason: `Unknown domain - defaulting to ${preferLocal ? 'local' : 'cloud'} (preferLocal=${preferLocal})`,
      confidence: 0.3,
      localFitness: OVERALL_FITNESS.local,
      cloudFitness: OVERALL_FITNESS.cloud,
    };
  }
  detectDomain(prompt: string): DomainType | undefined {
    const promptLower = prompt.toLowerCase();
    for (const [domain, keywords] of Object.entries(DOMAIN_KEYWORDS)) {
      for (const keyword of keywords) {
        if (promptLower.includes(keyword)) { return domain as DomainType; }
      }
    }
    for (const [domain, keywords] of this.dynamicKeywords) {
      for (const keyword of keywords) {
        if (promptLower.includes(keyword)) { return domain as DomainType; }
      }
    }
    return undefined;
  }
  getAllDomainKeywords(): Record<string, string[]> { return { ...DOMAIN_KEYWORDS, ...Object.fromEntries(this.dynamicKeywords) }; }
  isDomainSupported(domain: string): boolean { return Object.hasOwn(DOMAIN_ROUTING_DATA, domain) || this.dynamicKeywords.has(domain); }
  getRoutingStats(): {
    abTestResults: typeof AB_TEST_RESULTS;
    overallLocalFitness: number;
    overallCloudFitness: number;
    domains: Record<string, { winner: ModelChoice; advantage: string; confidence: number }>;
  } {
    return {
      abTestResults: AB_TEST_RESULTS,
      overallLocalFitness: OVERALL_FITNESS.local,
      overallCloudFitness: OVERALL_FITNESS.cloud,
      domains: Object.fromEntries(
        Object.entries(DOMAIN_ROUTING_DATA).map(([domain, config]) => [domain, { winner: config.optimalModel, advantage: config.advantage, confidence: config.confidence },]),
      ),
    };
  }
  getAll(): readonly GeneratorEntry[] { return this.entries; }
  clear(): void {
    this.entries = [];
    this.dynamicDomains.clear();
    this.dynamicKeywords.clear();
  }
}
export const generatorRegistry = new GeneratorRegistryClass();
