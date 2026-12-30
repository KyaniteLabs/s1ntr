import { describe, expect, it, vi } from 'vitest';
import { CompositeRenderTimeoutError } from '../../../src/composition/CompositeRenderGate.js';
import { composeStudioLayers } from '../../../src/tui-bridge/service/ProductCommands.js';

describe('composeStudioLayers render timeout', () => {
  it('propagates COMPOSITE_RENDER_TIMEOUT and does not record a generation', async () => {
    const begin = vi.fn();
    const host = {
      creativeRunCoordinator: {
        compose: vi.fn().mockRejectedValue(new CompositeRenderTimeoutError(30_000, 'layer 0 (html)')),
      },
      cognitiveWriter: { beginGenerationLineage: begin, writeBackGeneration: vi.fn() },
    };
    await expect(composeStudioLayers(host as never, { layers: [] } as never, {}))
      .rejects.toThrow(/COMPOSITE_RENDER_TIMEOUT/);
    expect(begin).not.toHaveBeenCalled();
  });
});
