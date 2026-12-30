import { BLENDER_BINARY_ENV, BLENDER_DEFAULT_BINARY, BLENDER_INSTALL_HINT } from './BlenderRenderer.js';
import { buildSandboxedCommand, hostSandboxDeps, type SandboxDeps } from './BlenderSandbox.js';
export interface BlenderReadiness { ready: boolean; problems: string[]; }
export function checkBlenderReadiness(
  platform: NodeJS.Platform = process.platform, deps: SandboxDeps = hostSandboxDeps(),
): BlenderReadiness {
  const problems: string[] = [];
  const binary = deps.hostEnv[BLENDER_BINARY_ENV] || BLENDER_DEFAULT_BINARY;
  if (!deps.which(binary)) {
    problems.push(`Blender executable not found: "${binary}". ${BLENDER_INSTALL_HINT}, or set ${BLENDER_BINARY_ENV} to the full path.`);
  } else {
    const plan = buildSandboxedCommand(platform, { command: binary, args: [], cwd: '/tmp', env: { SINTER_BLENDER_OUT: '/tmp', SINTER_BLENDER_SCRIPT: '/tmp/script.py' }, }, deps);
    if (!plan.ok) problems.push(plan.message);
  }
  return { ready: problems.length === 0, problems };
}
export function assertBlenderReady(
  platform: NodeJS.Platform = process.platform, deps: SandboxDeps = hostSandboxDeps(),
): void {
  const { ready, problems } = checkBlenderReadiness(platform, deps);
  if (!ready) throw new Error(`BLENDER_LANE_NOT_READY: this host cannot render Blender, so no model call was made. ${problems.join(' ')}`);
}
