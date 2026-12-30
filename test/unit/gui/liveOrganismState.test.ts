import { describe, expect, it } from 'vitest';
import {
  liveOrganismReducer,
  INITIAL_LIVE_ORGANISM_STATE,
  setPreviewRunResult,
  applyGalleryLoadFailure,
  resolveGalleryProjectsSelection,
} from '../../../gui/src/gui/liveOrganismState';

describe('liveOrganismReducer preview run result', () => {
  it('records a url and clears the error, and records an error without a url', () => {
    const withUrl = liveOrganismReducer(INITIAL_LIVE_ORGANISM_STATE, setPreviewRunResult('/preview?version=1', null));
    expect(withUrl).toEqual({ activeTab: 'create', previewUrl: '/preview?version=1', runError: null });

    const withError = liveOrganismReducer(INITIAL_LIVE_ORGANISM_STATE, setPreviewRunResult(null, 'Request failed'));
    expect(withError).toEqual({ activeTab: 'create', previewUrl: null, runError: 'Request failed' });
  });

  it('an error result replaces a stale preview url', () => {
    const withUrl = liveOrganismReducer(INITIAL_LIVE_ORGANISM_STATE, setPreviewRunResult('/preview?version=1', null));
    const withError = liveOrganismReducer(withUrl, setPreviewRunResult(null, 'boom'));
    expect(withError.previewUrl).toBeNull();
    expect(withError.runError).toBe('boom');
  });
});

describe('applyGalleryLoadFailure', () => {
  it('regression: a failed gallery load clears the stale project list, selection, and iterations alongside the banner', () => {
    const failed = applyGalleryLoadFailure({
      projects: ['2026-12-01--first', '2026-12-02--second'],
      selectedProject: '2026-12-01--first',
      iterations: [{ index: 0 }],
      galleryApiFailed: false,
    });
    expect(failed).toEqual({ projects: [], selectedProject: '', iterations: [], galleryApiFailed: true });
  });

  it('is idempotent on an already-failed, already-empty state', () => {
    const failed = { projects: [] as string[], selectedProject: '', iterations: [] as unknown[], galleryApiFailed: true };
    expect(applyGalleryLoadFailure(failed)).toBe(failed);
  });

  it('does not keep a failed flag when the state was never failed', () => {
    const healthy = applyGalleryLoadFailure({ projects: [], galleryApiFailed: false });
    expect(healthy).toEqual({ projects: [], selectedProject: '', iterations: [], galleryApiFailed: true });
  });
});

describe('resolveGalleryProjectsSelection', () => {
  it('clears selection and iterations when gallery returns empty', () => {
    expect(resolveGalleryProjectsSelection([], 'stale')).toEqual({
      projects: [],
      selectedProject: '',
      clearIterations: true,
    });
  });

  it('falls back to first project when current selection is missing', () => {
    expect(resolveGalleryProjectsSelection(['new-a', 'new-b'], 'old-gone')).toEqual({
      projects: ['new-a', 'new-b'],
      selectedProject: 'new-a',
      clearIterations: true,
    });
  });

  it('preserves valid current selection without clearing iterations', () => {
    expect(resolveGalleryProjectsSelection(['a', 'b'], 'b')).toEqual({
      projects: ['a', 'b'],
      selectedProject: 'b',
      clearIterations: false,
    });
  });
});
