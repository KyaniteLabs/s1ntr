export function resolveSinterProjectRoot(): string {
  const override = (process.env.SINTER_PROJECT_ROOT ?? process.env.LIMINAL_PROJECT_ROOT)?.trim();
  return override && override.length > 0 ? override : process.cwd();
}
