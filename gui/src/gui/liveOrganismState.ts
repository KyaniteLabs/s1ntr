export type GuiTab = 'showcase' | 'config' | 'create' | 'improve' | 'cockpit' | 'live' | 'liveMusic' | 'curator' | 'activity' | 'compost' | 'campaign';
export interface LiveOrganismState { activeTab: GuiTab; previewUrl: string | null; runError: string | null; }
export const INITIAL_LIVE_ORGANISM_STATE: LiveOrganismState = { activeTab: 'create', previewUrl: null, runError: null, };
export type LiveOrganismAction = | { type: 'SWITCH_VIEW'; tab: GuiTab } | { type: 'PREVIEW_RUN_RESULT'; url: string | null; error?: string | null } | { type: 'CLEAR_RUN_RESULT' };
export function liveOrganismReducer(
  state: LiveOrganismState, action: LiveOrganismAction
): LiveOrganismState {
  switch (action.type) {
    case 'SWITCH_VIEW':
      return { ...state, activeTab: action.tab };
    case 'PREVIEW_RUN_RESULT':
      return { ...state, previewUrl: action.url ?? null, runError: action.error ?? null, };
    case 'CLEAR_RUN_RESULT':
      return { ...state, previewUrl: null, runError: null };
    default:
      return state;
  }
}
export function switchToLiveOrganismView(tab: GuiTab): LiveOrganismAction { return { type: 'SWITCH_VIEW', tab }; }
export function setPreviewRunResult(url: string | null, error?: string | null): LiveOrganismAction { return { type: 'PREVIEW_RUN_RESULT', url, error }; }
export interface GalleryViewState { projects: string[]; selectedProject?: string; iterations?: unknown[]; galleryApiFailed: boolean; }
export function applyGalleryLoadFailure(state: GalleryViewState): GalleryViewState {
  if (
    state.galleryApiFailed && state.projects.length === 0 && (state.selectedProject ?? '') === '' && (state.iterations?.length ?? 0) === 0
  ) { return state; }
  return { projects: [], selectedProject: '', iterations: [], galleryApiFailed: true };
}
export function resolveGalleryProjectsSelection(
  incomingProjects: string[], currentSelectedProject: string,
): { projects: string[]; selectedProject: string; clearIterations: boolean } {
  if (incomingProjects.length === 0) { return { projects: [], selectedProject: '', clearIterations: true }; }
  if (!currentSelectedProject || !incomingProjects.includes(currentSelectedProject)) { return { projects: incomingProjects, selectedProject: incomingProjects[0], clearIterations: true }; }
  return { projects: incomingProjects, selectedProject: currentSelectedProject, clearIterations: false };
}
