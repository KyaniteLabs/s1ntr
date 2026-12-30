export function parseJsonOrNull(text: string): unknown | null {
  try {
    return JSON.parse(text);
  } catch { return null; }
}
