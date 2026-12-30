export function formatError(context: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `${context}: ${message}`;
}
export function formatErrorWithFallback(
  context: string, error: unknown, fallback: string = 'Unknown error'
): string {
  const message = error instanceof Error ? error.message : fallback;
  return `${context}: ${message}`;
}
export function isEnoent(error: unknown): boolean { return (error as NodeJS.ErrnoException | null | undefined)?.code === 'ENOENT'; }
