import type { CompositionEngine } from './CompositionEngine.js';
import { Logger } from '../utils/Logger.js';
import { SinterProject, SinterProjectV1, Composition, Animation, LayerMask, Asset, AssetType, } from './types.js';
import { fetchValidated, getAllowedHostsFromEnv } from '../security/UrlValidator.js';
interface JSZipLike {
  new (): { file(name: string, data: string | Uint8Array): void; generateAsync(options: { type: 'blob'; compression: 'DEFLATE' }): Promise<Blob>; };
  loadAsync(data: Blob): Promise<{ file(name: string): { async(type: 'string'): Promise<string>; async(type: 'uint8array'): Promise<Uint8Array>; } | null; }>;
}
export interface ExportOptions { includeAssets?: boolean; compress?: boolean; animations?: Animation[]; assets?: Asset[]; }
export interface ImportResult { animations: Animation[]; masks: LayerMask[]; assets: Asset[]; }
export interface ValidationResult { valid: boolean; errors?: string[]; }
export class ProjectSerializer {
  private supportedVersions = ['1.0', '2.0'];
  exportProject(
    engine: CompositionEngine, options?: ExportOptions
  ): SinterProject {
    const layers = engine.getLayers();
    const settings = engine.getSettings();
    const composition: Composition = {
      id: `comp_${Date.now()}`,
      layers,
      globalSettings: settings,
      metadata: { name: 'Exported Project', createdAt: new Date().toISOString(), modifiedAt: new Date().toISOString(), tags: [], },
    };
    const project: SinterProject = { version: '2.0', composition, metadata: { created: new Date().toISOString(), modified: new Date().toISOString(), }, };
    if (options?.animations && options.animations.length > 0) { project.animations = options.animations; }
    const maskManager = engine.getMaskManager();
    const masks = maskManager.getAllMasks();
    if (masks.length > 0) { project.masks = masks; }
    if (options?.assets && options.assets.length > 0) { project.assets = options.assets; }
    return project;
  }
  // eslint-disable-next-line @typescript-eslint/require-await
  async importProject(
    project: SinterProject | SinterProjectV1, engine: CompositionEngine
  ): Promise<ImportResult> {
    const validation = this.validateProject(project);
    if (!validation.valid) {
      throw new Error(`Invalid project: ${validation.errors?.join(', ')}`);
    }
    let v2Project: SinterProject;
    if (project.version === '1.0') { v2Project = this.migrateV1ToV2(project as SinterProjectV1); } else { v2Project = project as SinterProject; }
    engine.cleanup();
    const layerManager = engine.getLayerManager();
    layerManager.clear();
    for (const layer of v2Project.composition.layers) { layerManager.addLayer(layer); }
    engine.updateSettings(v2Project.composition.globalSettings);
    const maskManager = engine.getMaskManager();
    maskManager.clearMasks();
    if (v2Project.masks) {
      for (const mask of v2Project.masks) {
        maskManager.createMask(mask.sourceLayerId, mask.targetLayerId, mask.mode);
        const created = maskManager.getMasksForLayer(mask.targetLayerId).find(m => m.sourceLayerId === mask.sourceLayerId);
        if (created) { maskManager.updateMask(created.id, { invert: mask.invert, feather: mask.feather, }); }
      }
    }
    return { animations: v2Project.animations || [], masks: v2Project.masks || [], assets: v2Project.assets || [], };
  }
  async exportToZip(project: SinterProject): Promise<Blob> {
    if (typeof window !== 'undefined') {
      try {
        // SECURITY: Module path constructed to avoid compile-time resolution while preventing code injection
        const moduleName = 'js' + 'zip';
        const JSZip = await import(/* webpackIgnore: true */ moduleName)
          .then((m) => (m.default || m) as JSZipLike)
          .catch(() => null);
        if (!JSZip) throw new Error('JSZip not available');
        const zip = new JSZip();
        zip.file('project.json', JSON.stringify(project, null, 2));
        if (project.assets) {
          for (const asset of project.assets) {
            if (asset.data) {
              const binaryData = Uint8Array.from(atob(asset.data), c => c.charCodeAt(0));
              const extension = this.getAssetExtension(asset.type);
              zip.file(`assets/${asset.id}.${extension}`, binaryData);
            }
          }
        }
        return await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      } catch (err) { Logger.debug('ProjectSerializer', 'JSZip export failed, using fallback:', err); }
    }
    return this.createFallbackZip(project);
  }
  async importFromZip(zip: Blob): Promise<SinterProject> {
    if (typeof window !== 'undefined') {
      try {
        // SECURITY: Module path constructed to avoid compile-time resolution while preventing code injection
        const moduleName = 'js' + 'zip';
        const JSZip = await import(/* webpackIgnore: true */ moduleName)
          .then((m) => (m.default || m) as JSZipLike)
          .catch(() => null);
        if (!JSZip) throw new Error('JSZip not available');
        const zipContent = await JSZip.loadAsync(zip);
        const projectFile = zipContent.file('project.json');
        if (!projectFile) { throw new Error('ZIP archive missing project.json'); }
        const projectJson = await projectFile.async('string');
        const project = JSON.parse(projectJson) as SinterProject;
        if (project.assets) {
          for (const asset of project.assets) {
            const extension = this.getAssetExtension(asset.type);
            const assetFile = zipContent.file(`assets/${asset.id}.${extension}`);
            if (assetFile && !asset.data) {
              const binaryData = await assetFile.async('uint8array');
              asset.data = btoa(String.fromCharCode(...binaryData));
            }
          }
        }
        return project;
      } catch (error) {
        if (error instanceof Error && error.message.includes('project.json')) { throw error; }
        // Fall through to fallback
      }
    }
    const text = await zip.text();
    return JSON.parse(text) as SinterProject;
  }
  async importFromURL(url: string, fetchImpl?: typeof fetch): Promise<SinterProject> {
    const response = await fetchValidated(url, { allowedHosts: getAllowedHostsFromEnv(), allowPrivateIPs: false, allowLocalhost: process.env.LIMINAL_ALLOW_LOCALHOST_LLM === 'true' }, undefined, fetchImpl);
    if (!response.ok) {
      await response.body?.cancel?.().catch(() => undefined);
      throw new Error(`Failed to fetch project: ${response.status} ${response.statusText}`);
    }
    const project = (await response.json()) as SinterProject;
    const validation = this.validateProject(project);
    if (!validation.valid) {
      throw new Error(`Invalid project from URL: ${validation.errors?.join(', ')}`);
    }
    return project;
  }
  migrateV1ToV2(project: SinterProjectV1): SinterProject { return { version: '2.0', composition: project.composition, metadata: project.metadata, animations: [], masks: [], assets: [], }; }
  validateProject(project: unknown): ValidationResult {
    const errors: string[] = [];
    if (!project || typeof project !== 'object') { return { valid: false, errors: ['Project must be an object'] }; }
    const p = project as Record<string, unknown>;
    if (!p.version || typeof p.version !== 'string') { errors.push('Missing or invalid version'); } else if (!this.supportedVersions.includes(p.version)) {
      errors.push(`Unsupported version: ${p.version}. Supported: ${this.supportedVersions.join(', ')}`);
    }
    if (!p.composition || typeof p.composition !== 'object') { errors.push('Missing composition'); } else {
      const comp = p.composition as Record<string, unknown>;
      if (!comp.id || typeof comp.id !== 'string') { errors.push('Composition missing id'); }
      if (!Array.isArray(comp.layers)) { errors.push('Composition missing layers array'); } else {
        for (let i = 0; i < comp.layers.length; i++) {
          const layerError = this.validateLayer(comp.layers[i], i);
          if (layerError) { errors.push(layerError); }
        }
      }
      if (!comp.globalSettings || typeof comp.globalSettings !== 'object') { errors.push('Composition missing globalSettings'); }
      if (!comp.metadata || typeof comp.metadata !== 'object') { errors.push('Composition missing metadata'); }
    }
    return { valid: errors.length === 0, errors: errors.length > 0 ? errors : undefined, };
  }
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
  private createFallbackZip(project: SinterProject): Blob {
    const json = JSON.stringify(project, null, 2);
    return new Blob([json], { type: 'application/zip' });
  }
  private getAssetExtension(type: AssetType): string {
    switch (type) {
      case 'image':
        return 'png';
      case 'audio':
        return 'mp3';
      case 'font':
        return 'woff2';
      case 'data':
        return 'json';
      default:
        return 'bin';
    }
  }
}
export default ProjectSerializer;
