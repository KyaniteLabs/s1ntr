import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
const ALLOWED: RegExp[] = [
  /^(SINTER_|LIMINAL_)?[A-Z0-9_]*_API_KEY$/,
  /^(SINTER_|LIMINAL_)?[A-Z0-9_]*_MODEL$/,
  /^SINTER_LOG_LEVEL$/,
];
export interface ProjectDotenvResult { applied: string[]; ignored: string[]; }
export function isAllowedDotenvName(name: string): boolean { return ALLOWED.some((re) => re.test(name)); }
function brandAlias(name: string): string {
  if (name.startsWith("SINTER_")) return `LIMINAL_${name.slice("SINTER_".length)}`;
  if (name.startsWith("LIMINAL_")) return `SINTER_${name.slice("LIMINAL_".length)}`;
  return name;
}
export function loadProjectDotenv(
  options: { cwd?: string; env?: NodeJS.ProcessEnv; warn?: (line: string) => void } = {},
): ProjectDotenvResult {
  const env = options.env ?? process.env;
  const warn = options.warn ?? ((line: string) => process.stderr.write(`${line}\n`));
  const file = path.join(options.cwd ?? process.cwd(), ".env");
  const result: ProjectDotenvResult = { applied: [], ignored: [] };
  let parsed: Record<string, string>;
  try {
    parsed = dotenv.parse(fs.readFileSync(file));
  } catch { return result; }
  const trustAll = env.SINTER_TRUST_DOTENV === "1";
  for (const [name, value] of Object.entries(parsed)) {
    if (env[name] !== undefined || env[brandAlias(name)] !== undefined) continue;
    if (trustAll || isAllowedDotenvName(name)) {
      env[name] = value;
      result.applied.push(name);
    } else { result.ignored.push(name); }
  }
  if (result.ignored.length > 0) {
    warn(
      `Ignored from ./.env: ${result.ignored.join(", ")} (export them in your shell, or set SINTER_TRUST_DOTENV=1 to load the whole file).`,
    );
  }
  return result;
}
