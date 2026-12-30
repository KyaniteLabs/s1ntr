/**
 * Secure sandbox configuration for Puppeteer
 * 
 * SECURITY WARNING: Disabling the sandbox (--no-sandbox) should ONLY be done
 * in containerized environments with proper seccomp/apparmor profiles.
 * In production, always use the sandbox.
 */
import { Logger } from '../utils/Logger.js';
import { prepareBrowserScratch } from '../utils/scratchSpace.js';
export interface SandboxConfig { disableSandbox: boolean; extraArgs: string[]; }
export const SECURE_CHROME_ARGS = [
  '--disable-dev-shm-usage',     // Required for Docker
  '--no-first-run',              // Skip first run wizards
  '--disable-gpu',               // Disable GPU acceleration
  '--disable-features=IsolateOrigins,site-per-process', // Performance
  '--simulate-outdated-no-au=Tue, 31 Dec 2099 23:59:59 GMT', // Suppress branded Chrome updater holding stdio open on exit
];
export const SOFTWARE_WEBGL_ARGS = ['--enable-unsafe-swiftshader'];
/**
 * Dangerous arguments that disable security (use only when absolutely necessary)
 */
export const DANGEROUS_CHROME_ARGS = [
  '--no-sandbox',              // Disables Chrome sandbox
  '--disable-setuid-sandbox',  // Disables setuid sandbox
];
export function getChromeArgs(options?: { forceDisableSandbox?: boolean }): string[] {
  const disableSandboxEnv = process.env.LIMINAL_DISABLE_SANDBOX === 'true';
  const shouldDisableSandbox = options?.forceDisableSandbox && disableSandboxEnv;
  const args = [...SECURE_CHROME_ARGS, ...SOFTWARE_WEBGL_ARGS];
  if (shouldDisableSandbox) {
    Logger.warn('SandboxConfig', 'Chrome sandbox is disabled. This should only be used in containerized environments with seccomp/AppArmor profiles.');
    args.push(...DANGEROUS_CHROME_ARGS);
  }
  return args;
}
let warnedNoUsableSandbox = false;
export const NO_USABLE_SANDBOX = /Chromium sandboxing failed|No usable sandbox|crbug\.com\/(?:357670|638180)/i;
export async function launchPlaywrightChromium<O extends object, B>(
  chromium: { launch(options: O & { chromiumSandbox?: boolean }): Promise<B> }, options: O,
): Promise<B> {
  prepareBrowserScratch();
  if (process.env.LIMINAL_DISABLE_SANDBOX === 'true') { return chromium.launch({ ...options, chromiumSandbox: false }); }
  try {
    return await chromium.launch({ ...options, chromiumSandbox: true });
  } catch (err) {
    if (process.platform !== 'linux' || !NO_USABLE_SANDBOX.test(err instanceof Error ? err.message : String(err))) throw err;
    if (!warnedNoUsableSandbox) {
      warnedNoUsableSandbox = true;
      Logger.warn('SandboxConfig', 'Chromium has no usable OS sandbox on this host, so it runs ' + 'unsandboxed. Give Chromium an AppArmor profile that allows userns, or set '
        + 'LIMINAL_DISABLE_SANDBOX=true to choose this on purpose.');
    }
    return chromium.launch({ ...options, chromiumSandbox: false });
  }
}
export function sandboxOptOutArgs(): string[] {
  if (process.env.LIMINAL_DISABLE_SANDBOX !== 'true') return [];
  Logger.warn('SandboxConfig', 'Chrome sandbox is disabled. This should only be used in containerized environments with seccomp/AppArmor profiles.');
  return [...DANGEROUS_CHROME_ARGS];
}
export function isSandboxEnabled(args: string[]): boolean { return !args.includes('--no-sandbox'); }
export function isNetworkIsolatedRenderEnabled(): boolean { return process.env.LIMINAL_NETWORK_ISOLATED_RENDER === 'true'; }
