/**
 * ProjectSerializer - Import/Export v2.0
 *
 * Handles serialization and deserialization of Sinter projects
 * with support for:
 * - v2.0 format with groups, animations, and masks
 * - Backward compatibility with v1.0
 * - ZIP export/import with assets
 * - Import from URL
 */

import type { CompositionEngine } from './CompositionEngine.js';
import {
  SinterProject,
  SinterProjectV1,
  Composition,
  Animation,
  LayerMask,
  Asset,
} from './types.js';
import { fetchValidated, getAllowedHostsFromEnv } from '../security/UrlValidator.js';

// Bound decoded project data, including inline assets. Allow room for
// ZIP framing and uncompressible deflate blocks above this on disk.
const MAX_PROJECT_BYTES = 128 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = MAX_PROJECT_BYTES + 1024 * 1024;

/** Export options for project serialization */
export interface ExportOptions {
  /** Include external assets as base64 data */
  includeAssets?: boolean;

  /** Compress output (for ZIP export) */
  compress?: boolean;

  /** Animations to include */
  animations?: Animation[];

  /** Assets to include */
  assets?: Asset[];
}

/** Import result containing loaded data */
export interface ImportResult {
  /** Loaded animations */
  animations: Animation[];

  /** Loaded masks */
  masks: LayerMask[];

  /** Loaded assets */
  assets: Asset[];
}

/** Validation result */
export interface ValidationResult {
  /** Whether project is valid */
  valid: boolean;

  /** Validation errors if invalid */
  errors?: string[];
}

/**
 * ProjectSerializer - Handles import/export of Sinter projects
 */
export class ProjectSerializer {
  private supportedVersions = ['1.0', '2.0'];

  /**
   * Export a composition engine's state to Sinter project format.
   */
  exportProject(
    engine: CompositionEngine,
    options?: ExportOptions
  ): SinterProject {
    const layers = engine.getLayers();
    const settings = engine.getSettings();

    const composition: Composition = {
      id: `comp_${Date.now()}`,
      layers,
      globalSettings: settings,
      metadata: {
        name: 'Exported Project',
        createdAt: new Date().toISOString(),
        modifiedAt: new Date().toISOString(),
        tags: [],
      },
    };

    const project: SinterProject = {
      version: '2.0',
      composition,
      metadata: {
        created: new Date().toISOString(),
        modified: new Date().toISOString(),
      },
    };

    // Include animations if provided
    if (options?.animations && options.animations.length > 0) {
      project.animations = options.animations;
    }

    // Include masks from mask manager
    const maskManager = engine.getMaskManager();
    const masks = maskManager.getAllMasks();
    if (masks.length > 0) {
      project.masks = masks;
    }

    // Include assets if provided
    if (options?.assets && options.assets.length > 0) {
      project.assets = options.assets;
    }

    return project;
  }

  /**
   * Import a Sinter project into a composition engine.
   * Returns the imported animations, masks, and assets.
   */
  // eslint-disable-next-line @typescript-eslint/require-await
  async importProject(
    project: SinterProject | SinterProjectV1,
    engine: CompositionEngine
  ): Promise<ImportResult> {
    // Validate project
    const validation = this.validateProject(project);
    if (!validation.valid) {
      throw new Error(`Invalid project: ${validation.errors?.join(', ')}`);
    }

    // Migrate v1.0 to v2.0 if needed
    let v2Project: SinterProject;
    if (project.version === '1.0') {
      v2Project = this.migrateV1ToV2(project as SinterProjectV1);
    } else {
      v2Project = project as SinterProject;
    }

    // Clear existing state
    engine.cleanup();

    // Import layers
    const layerManager = engine.getLayerManager();
    layerManager.clear(); // Clear existing layers first
    for (const layer of v2Project.composition.layers) {
      layerManager.addLayer(layer);
    }

    // Import settings
    engine.updateSettings(v2Project.composition.globalSettings);

    // Import masks
    const maskManager = engine.getMaskManager();
    maskManager.clearMasks();
    if (v2Project.masks) {
      for (const mask of v2Project.masks) {
        maskManager.createMask(mask.sourceLayerId, mask.targetLayerId, mask.mode);
        const created = maskManager.getMasksForLayer(mask.targetLayerId).find(
          m => m.sourceLayerId === mask.sourceLayerId
        );
        if (created) {
          maskManager.updateMask(created.id, {
            invert: mask.invert,
            feather: mask.feather,
          });
        }
      }
    }

    return {
      animations: v2Project.animations || [],
      masks: v2Project.masks || [],
      assets: v2Project.assets || [],
    };
  }

  /** One portable ZIP entry. Embedded assets already live in project.json. */
  async exportToZip(project: SinterProject): Promise<Blob> {
    const { zipSync } = await import('fflate');
    const validation = this.validateProject(project);
    if (!validation.valid) throw new Error(`Invalid project: ${validation.errors?.join(', ')}`);
    const data = new TextEncoder().encode(JSON.stringify(project));
    if (data.byteLength > MAX_PROJECT_BYTES) throw new Error('Project exceeds size limit');
    const bytes = zipSync({ 'project.json': data });
    return new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
  }

  /** Also read JSON blobs emitted by the legacy Node export, even with a ZIP MIME type. */
  async importFromZip(zip: Blob): Promise<SinterProject> {
    if (zip.size > MAX_ARCHIVE_BYTES) throw new Error('Project archive exceeds size limit');
    const bytes = new Uint8Array(await zip.arrayBuffer());
    let data = bytes;
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const { unzipSync } = await import('fflate');
      let found = false;
      const entries = unzipSync(bytes, {
        filter(entry) {
          if (entry.name !== 'project.json') return false;
          if (found) throw new Error('ZIP archive contains duplicate project.json entries');
          if (entry.originalSize > MAX_PROJECT_BYTES) throw new Error('Project exceeds size limit');
          found = true;
          return true;
        },
      });
      if (!found) throw new Error('ZIP archive missing project.json');
      data = new Uint8Array(entries['project.json']);
    }
    if (data.byteLength > MAX_PROJECT_BYTES) throw new Error('Project exceeds size limit');
    const project = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data)) as SinterProject;
    const validation = this.validateProject(project);
    if (!validation.valid) throw new Error(`Invalid project: ${validation.errors?.join(', ')}`);
    return project;
  }

  /**
   * Import project from URL.
   */
  async importFromURL(url: string, fetchImpl?: typeof fetch): Promise<SinterProject> {
    // Validate the URL and every redirect hop to prevent SSRF. Without a
    // fetchImpl, each connection is pinned to an address that passed the check.
    const response = await fetchValidated(url, {
      allowedHosts: getAllowedHostsFromEnv(),
      allowPrivateIPs: false,
      allowLocalhost: process.env.LIMINAL_ALLOW_LOCALHOST_LLM === 'true'
    }, undefined, fetchImpl);
    if (!response.ok) {
      throw new Error(`Failed to fetch project: ${response.status} ${response.statusText}`);
    }

    const project = (await response.json()) as SinterProject;

    // Validate imported project
    const validation = this.validateProject(project);
    if (!validation.valid) {
      throw new Error(`Invalid project from URL: ${validation.errors?.join(', ')}`);
    }

    return project;
  }

  /**
   * Migrate a v1.0 project to v2.0 format.
   */
  migrateV1ToV2(project: SinterProjectV1): SinterProject {
    return {
      version: '2.0',
      composition: project.composition,
      metadata: project.metadata,
      animations: [],
      masks: [],
      assets: [],
    };
  }

  /**
   * Validate a project structure.
   */
  validateProject(project: unknown): ValidationResult {
    const errors: string[] = [];

    if (!project || typeof project !== 'object') {
      return { valid: false, errors: ['Project must be an object'] };
    }

    const p = project as Record<string, unknown>;

    // Check version
    if (!p.version || typeof p.version !== 'string') {
      errors.push('Missing or invalid version');
    } else if (!this.supportedVersions.includes(p.version)) {
      errors.push(`Unsupported version: ${p.version}. Supported: ${this.supportedVersions.join(', ')}`);
    }

    // Check composition
    if (!p.composition || typeof p.composition !== 'object') {
      errors.push('Missing composition');
    } else {
      const comp = p.composition as Record<string, unknown>;

      // Check composition required fields
      if (!comp.id || typeof comp.id !== 'string') {
        errors.push('Composition missing id');
      }

      if (!Array.isArray(comp.layers)) {
        errors.push('Composition missing layers array');
      } else {
        // Validate each layer
        for (let i = 0; i < comp.layers.length; i++) {
          const layerError = this.validateLayer(comp.layers[i], i);
          if (layerError) {
            errors.push(layerError);
          }
        }
      }

      if (!comp.globalSettings || typeof comp.globalSettings !== 'object') {
        errors.push('Composition missing globalSettings');
      }

      if (!comp.metadata || typeof comp.metadata !== 'object') {
        errors.push('Composition missing metadata');
      }
    }

    return {
      valid: errors.length === 0,
      errors: errors.length > 0 ? errors : undefined,
    };
  }

  /**
   * Validate a layer structure.
   */
  private validateLayer(layer: unknown, index: number): string | null {
    if (!layer || typeof layer !== 'object') {
      return `Layer ${index} must be an object`;
    }

    const l = layer as Record<string, unknown>;

    if (!l.id || typeof l.id !== 'string') {
      return `Layer ${index} missing id`;
    }

    if (!l.type || typeof l.type !== 'string') {
      return `Layer ${index} (${l.id}) missing type`;
    }

    if (typeof l.code !== 'string') {
      return `Layer ${index} (${l.id}) missing code`;
    }

    if (!l.config || typeof l.config !== 'object') {
      return `Layer ${index} (${l.id}) missing config`;
    }

    if (!l.metadata || typeof l.metadata !== 'object') {
      return `Layer ${index} (${l.id}) missing metadata`;
    }

    if (typeof l.enabled !== 'boolean') {
      return `Layer ${index} (${l.id}) missing enabled flag`;
    }

    if (typeof l.locked !== 'boolean') {
      return `Layer ${index} (${l.id}) missing locked flag`;
    }

    return null;
  }
}

export default ProjectSerializer;
