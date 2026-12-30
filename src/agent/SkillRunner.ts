import type { LoadedSkill } from '../harness/skills/SkillLoader.js';
import { SkillLoader } from '../harness/skills/SkillLoader.js';
export interface SkillRunResult { skillName: string; prompt: string; target: 'creative' | 'engineering' | 'chat'; durationMs: number; }
export class SkillRunner {
  private readonly loader: SkillLoader;
  constructor(loader?: SkillLoader) { this.loader = loader ?? new SkillLoader(); }
  async resolve(
    skillName: string, userArgs: Record<string, string> = {},
  ): Promise<SkillRunResult | null> {
    const start = Date.now();
    const skill = await this.loader.loadSkill(skillName);
    if (!skill) return null;
    const target = this.inferTarget(skill);
    const prompt = this.expandTemplate(skill.content, { input: userArgs.input ?? '', date: new Date().toISOString().split('T')[0], ...userArgs, });
    return { skillName: skill.name, prompt, target, durationMs: Date.now() - start, };
  }
  private inferTarget(skill: LoadedSkill): 'creative' | 'engineering' | 'chat' {
    if (skill.mode === 'make' || skill.mode === 'remix' || skill.profile === 'creative') { return 'creative'; }
    if (skill.mode === 'improve' || skill.profile === 'engineering') { return 'engineering'; }
    return 'chat';
  }
  private expandTemplate(template: string, vars: Record<string, string>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => { return vars[key] ?? match; });
  }
}
