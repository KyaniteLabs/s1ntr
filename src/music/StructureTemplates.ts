export type SectionType = | 'intro' | 'verse' | 'chorus' | 'bridge' | 'outro' | 'pre-chorus';
export interface SongSection { type: SectionType; index: number; label: string; }
export interface StructureTemplate { name: string; sections: SongSection[]; }
function buildSections(raw: SectionType[]): SongSection[] {
  const counters: Partial<Record<SectionType, number>> = {};
  return raw.map((type, index) => {
    const count = (counters[type] ?? 0) + 1;
    counters[type] = count;
    const needsNumber = type === 'verse' || type === 'chorus' || type === 'bridge' || type === 'pre-chorus';
    const label = needsNumber
      ? `${capitalize(type)} ${count}`
      : capitalize(type);
    return { type, index, label };
  });
}
function capitalize(value: string): string { return value.charAt(0).toUpperCase() + value.slice(1); }
const templates: Record<string, StructureTemplate> = {
  pop: { name: 'pop', sections: buildSections(['verse', 'chorus', 'verse', 'chorus',]), },
  rap: { name: 'rap', sections: buildSections(['intro', 'verse', 'chorus', 'verse', 'chorus', 'outro',]), },
  ballad: { name: 'ballad', sections: buildSections(['verse', 'verse', 'verse', 'verse',]), },
  punk: { name: 'punk', sections: buildSections(['verse', 'chorus', 'verse', 'chorus',]), },
  'singer-songwriter': { name: 'singer-songwriter', sections: buildSections(['verse', 'verse', 'chorus', 'verse', 'chorus',]), },
};
export function getTemplate(name: string): StructureTemplate {
  const key = name.toLowerCase();
  const template = Object.hasOwn(templates, key) ? templates[key] : undefined;
  if (!template) {
    const available = Object.keys(templates).join(', ');
    throw new Error(
      `Unknown structure template "${name}". Available: ${available}`,
    );
  }
  return template;
}
export function listTemplates(): string[] { return Object.keys(templates); }
export function buildStructureFromTemplate(
  name: string, title?: string,
): { sections: SongSection[]; metadata: { title: string; template: string; sectionCount: number }; } {
  const template = getTemplate(name);
  return { sections: template.sections, metadata: { title: title ?? 'Untitled', template: template.name, sectionCount: template.sections.length, }, };
}
export interface ParametricSongSection extends SongSection {
  readonly bars: number;
  readonly energy: number;
}
export function synthesizeParametricSongStructure(
  prompt: string, title?: string,
): { sections: ParametricSongSection[]; metadata: { title: string; totalBars: number; arc: string } } {
  const text = String(prompt ?? '').toLowerCase();
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  h >>>= 0;
  const raw: SectionType[] = /(ambient|drone|meditat|slow)/.test(text)
    ? ['intro', 'verse', 'bridge', 'outro']
    : /(rap|hip-?hop|trap|beat)/.test(text)
      ? ['intro', 'verse', 'chorus', 'verse', 'chorus', 'bridge', 'outro']
      : /(epic|cinema|film|score|build)/.test(text)
        ? ['intro', 'verse', 'pre-chorus', 'chorus', 'bridge', 'chorus', 'outro']
        : (['intro', 'verse', 'pre-chorus', 'chorus', 'verse', 'bridge', 'chorus', 'outro'].slice(0, 5 + (h % 4)) as SectionType[]);
  const baseSections = buildSections(raw);
  const energyMap: Record<SectionType, number> = { intro: 0.25, verse: 0.52, 'pre-chorus': 0.72, chorus: 0.92, bridge: 0.62, outro: 0.28 };
  const barPool = [4, 8, 12, 16];
  const sections: ParametricSongSection[] = baseSections.map((sec, i) => ({
    ...sec,
    bars: sec.type === 'intro' || sec.type === 'outro' ? 4 + ((h >>> (i % 8)) % 2) * 4 : barPool[((h >>> (i + 2)) % 3) + (sec.type === 'chorus' ? 1 : 0)] ?? 8,
    energy: Number(Math.max(0.15, Math.min(1, energyMap[sec.type] + (((h >>> (i * 3)) % 11) - 5) * 0.02)).toFixed(2)),
  }));
  const totalBars = sections.reduce((sum, s) => sum + s.bars, 0);
  const arc = /(ambient|drone)/.test(text) ? 'tidal-swell' : /(cinema|film|epic)/.test(text) ? 'three-act-crescendo' : 'contrast-resolve';
  return { sections, metadata: { title: title ?? 'Untitled', totalBars, arc } };
}
