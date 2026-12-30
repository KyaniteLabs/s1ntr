export type WorkbenchModeId = 'showcase' | 'generate' | 'improve' | 'review' | 'evolve' | 'observe' | 'settings' | 'campaign' | 'cockpit';
export interface WorkbenchMode { id: WorkbenchModeId; label: string; legacyTabs: string[]; operator?: boolean; }
export const WORKBENCH_MODES: WorkbenchMode[] = [
  { id: 'generate', label: 'Create', legacyTabs: ['create', 'liveMusic'] },
  { id: 'showcase', label: 'Gallery', legacyTabs: ['showcase'] },
  { id: 'settings', label: 'Settings', legacyTabs: ['config'] },
  { id: 'campaign', label: 'Campaign', legacyTabs: ['campaign'], operator: true },
  { id: 'cockpit', label: 'Cockpit', legacyTabs: ['cockpit'], operator: true },
  { id: 'improve', label: 'Improve', legacyTabs: ['improve'], operator: true },
  { id: 'review', label: 'Review', legacyTabs: ['live'], operator: true },
  { id: 'evolve', label: 'Evolve', legacyTabs: ['compost'], operator: true },
  { id: 'observe', label: 'Observe', legacyTabs: ['activity'], operator: true },
];
export function getWorkbenchMode(tab: string): WorkbenchMode { return WORKBENCH_MODES.find((mode) => mode.legacyTabs.includes(tab)) ?? WORKBENCH_MODES[0]; }
export function getVisibleModes(showOperator: boolean): WorkbenchMode[] { return WORKBENCH_MODES.filter((mode) => showOperator || !mode.operator); }
export function isOperatorMode(): boolean {
  try {
    if (new URLSearchParams(window.location.search).has('operator')) return true;
    return window.localStorage.getItem('sinter.operator') === '1';
  } catch { return false; }
}
export function shouldRenderLegacyPanel(tab: string): boolean { return tab !== 'create' && tab !== 'improve'; }
