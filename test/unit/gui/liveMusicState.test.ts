import { describe, expect, it } from 'vitest';
import {
  INITIAL_LIVE_MUSIC_ERROR,
  setLiveMusicLaneError,
  anyLiveMusicLaneFailed,
  liveMusicRetryLane,
  liveMusicRetryLanes,
  type LiveMusicErrorState,
} from '../../../gui/src/gui/liveMusicState';

describe('liveMusicState error lanes', () => {
  it('starts with both lanes clean', () => {
    expect(INITIAL_LIVE_MUSIC_ERROR).toEqual({ music: false, visuals: false });
    expect(anyLiveMusicLaneFailed(INITIAL_LIVE_MUSIC_ERROR)).toBe(false);
    expect(liveMusicRetryLane(INITIAL_LIVE_MUSIC_ERROR)).toBeNull();
    expect(liveMusicRetryLanes(INITIAL_LIVE_MUSIC_ERROR)).toEqual([]);
  });

  it('regression: regenerating visuals keeps a still-failing music error visible', () => {
    // Before the lane split, one shared error flag meant visuals generation
    // cleared the music error without any music recovery having happened.
    const musicFailed = setLiveMusicLaneError(INITIAL_LIVE_MUSIC_ERROR, 'music', true);
    const afterVisualsStart = setLiveMusicLaneError(musicFailed, 'visuals', false);
    expect(afterVisualsStart).toEqual({ music: true, visuals: false });
    expect(anyLiveMusicLaneFailed(afterVisualsStart)).toBe(true);
    expect(liveMusicRetryLane(afterVisualsStart)).toBe('music');
    expect(liveMusicRetryLanes(afterVisualsStart)).toEqual(['music']);
  });

  it('records and clears each lane independently', () => {
    const both = setLiveMusicLaneError(
      setLiveMusicLaneError(INITIAL_LIVE_MUSIC_ERROR, 'music', true),
      'visuals',
      true,
    );
    expect(both).toEqual({ music: true, visuals: true });
    expect(anyLiveMusicLaneFailed(both)).toBe(true);
    expect(liveMusicRetryLane(both)).toBe('music');
    expect(liveMusicRetryLanes(both)).toEqual(['music', 'visuals']);

    const musicRecovered = setLiveMusicLaneError(both, 'music', false);
    expect(musicRecovered).toEqual({ music: false, visuals: true });
    expect(liveMusicRetryLane(musicRecovered)).toBe('visuals');
    expect(liveMusicRetryLanes(musicRecovered)).toEqual(['visuals']);

    const clean = setLiveMusicLaneError(musicRecovered, 'visuals', false);
    expect(clean).toEqual({ music: false, visuals: false });
    expect(anyLiveMusicLaneFailed(clean)).toBe(false);
    expect(liveMusicRetryLane(clean)).toBeNull();
    expect(liveMusicRetryLanes(clean)).toEqual([]);
  });

  it('returns the same object when a lane state does not change', () => {
    const prev: LiveMusicErrorState = { music: true, visuals: false };
    expect(setLiveMusicLaneError(prev, 'music', true)).toBe(prev);
    expect(setLiveMusicLaneError(prev, 'visuals', false)).toBe(prev);
  });
});
