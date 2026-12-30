export interface PrepressStats {
  width: number;
  height: number;
  activeRatio: number;
  borderInkRatio: number;
  pageErrors?: readonly string[];
  consoleErrors?: readonly string[];
  webglOk?: boolean | null;
  clampedNegativeArcCount?: number;
  clampedNegativeRectCount?: number;
}

export interface PrepressVerdict {
  ok: boolean;
  reasons: string[];
}

export const AUDIO_PREPRESS_DOMAINS: ReadonlySet<string> = new Set(['strudel', 'tone', 'audio']);

export function evaluatePrepressPhysics(stats: PrepressStats | null | undefined, medium: string | null = null): PrepressVerdict {
  const reasons: string[] = [];
  if (!stats || typeof stats !== 'object') { return { ok: false, reasons: ['missing_render_stats'] }; }
  if (!Number.isFinite(stats.width) || !Number.isFinite(stats.height) || stats.width < 512 || stats.height < 512) { reasons.push('invalid_dimensions'); }
  const pageErrors = Array.isArray(stats.pageErrors) ? stats.pageErrors : [];
  if (pageErrors.length > 0) reasons.push(`page_errors:${pageErrors.length}`);
  const consoleErrors = Array.isArray(stats.consoleErrors) ? stats.consoleErrors : [];
  if (consoleErrors.length > 0) reasons.push(`console_errors:${consoleErrors.length}`);
  if (stats.clampedNegativeArcCount !== undefined && (!Number.isFinite(stats.clampedNegativeArcCount) || stats.clampedNegativeArcCount !== 0)) {
    reasons.push(`negative_arc_radius:${stats.clampedNegativeArcCount}`);
  }
  if (stats.clampedNegativeRectCount !== undefined && (!Number.isFinite(stats.clampedNegativeRectCount) || stats.clampedNegativeRectCount !== 0)) {
    reasons.push(`negative_rect_dimension:${stats.clampedNegativeRectCount}`);
  }
  if (stats.webglOk === false || (medium === 'glsl' && stats.webglOk !== true)) { reasons.push('webgl_context_failed'); }
  const normMedium = typeof medium === 'string' ? medium.trim().toLowerCase() : '';
  if (!AUDIO_PREPRESS_DOMAINS.has(normMedium)) {
    if (!Number.isFinite(stats.activeRatio) || stats.activeRatio < 0.03) {
      reasons.push(`blank_or_sparse:${stats.activeRatio}`);
    } else if (stats.activeRatio > 0.92) {
      reasons.push(`overfilled_canvas:${stats.activeRatio}`);
    }
    if (!Number.isFinite(stats.borderInkRatio) || stats.borderInkRatio > 0.35) {
      reasons.push(`bleed_margin_violation:${stats.borderInkRatio}`);
    }
  }
  return { ok: reasons.length === 0, reasons };
}
