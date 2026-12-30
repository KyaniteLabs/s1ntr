export type LiveMusicLane = 'music' | 'visuals';
export interface LiveMusicErrorState { music: boolean; visuals: boolean; }
export const INITIAL_LIVE_MUSIC_ERROR: LiveMusicErrorState = { music: false, visuals: false };
export function setLiveMusicLaneError(
  prev: LiveMusicErrorState, lane: LiveMusicLane, failed: boolean,
): LiveMusicErrorState {
  if (prev[lane] === failed) return prev;
  return { ...prev, [lane]: failed };
}
export function anyLiveMusicLaneFailed(state: LiveMusicErrorState): boolean { return state.music || state.visuals; }
export function liveMusicRetryLane(state: LiveMusicErrorState): LiveMusicLane | null {
  if (state.music) return 'music';
  if (state.visuals) return 'visuals';
  return null;
}
export function liveMusicRetryLanes(state: LiveMusicErrorState): LiveMusicLane[] { return (['music', 'visuals'] as const).filter((lane) => state[lane]); }
