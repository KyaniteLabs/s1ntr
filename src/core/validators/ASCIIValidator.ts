export interface ASCIIValidationResult { valid: boolean; errors: string[]; }
export class ASCIIValidator {
  private static readonly VALID_ASCII_CHARS = new Set([
    ' ', '!', '"', '#', '$', '%', '&', "'", '(', ')', '*', '+', ',', '-', '.', '/',
    '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
    ':', ';', '<', '=', '>', '?', '@',
    'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
    'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
    '[', '\\', ']', '^', '_', '`',
    'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm',
    'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z',
    '{', '|', '}', '~',
    '─', '│', '┌', '┐', '└', '┘', '├', '┤', '┬', '┴', '┼',
    '═', '║', '╔', '╗', '╚', '╝', '╠', '╣', '╦', '╩', '╬',
    '█', '▀', '▄', '▌', '▐', '░', '▒', '▓',
    '★', '☆', '♠', '♥', '♦', '♣', '•', '○', '●', '◐', '◑', '◒', '◓',
    '←', '↑', '→', '↓', '↔', '↕', '╱', '╲', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█',
  ]);
  static validate(code: string): ASCIIValidationResult {
    const errors: string[] = [];
    const trimmed = code.trim();
    if (!trimmed) {
      errors.push('Code is empty');
      return { valid: false, errors };
    }
    errors.push(...this.validateStructure(trimmed));
    errors.push(...this.validateCharacters(trimmed));
    errors.push(...this.validateQuality(trimmed));
    return { valid: errors.length === 0, errors };
  }
  private static validateStructure(code: string): string[] {
    const errors: string[] = [];
    const lines = code.split('\n');
    let maxLineLength = 0;
    let minLineLength = Infinity;
    for (const line of lines) {
      const len = line.length;
      maxLineLength = Math.max(maxLineLength, len);
      minLineLength = Math.min(minLineLength, len);
    }
    if (maxLineLength > minLineLength * 3 && minLineLength > 0) {
      // Lines vary significantly - might be intentional or malformed
    }
    return errors;
  }
  private static readonly SANITIZE_MAP: Record<string, string> = { '◈': '♦', '◆': '♦', '◇': '♦', '◉': '●', '◎': '○', '◠': '-', '◡': '_', '✦': '★', '✧': '☆', };
  static sanitize(code: string): string {
    let out = '';
    for (const char of code) {
      const codePoint = char.codePointAt(0) ?? 0;
      const isStandardAscii = codePoint >= 32 && codePoint <= 126;
      if (isStandardAscii || char === '\n' || char === '\r' || char === '\t' || this.VALID_ASCII_CHARS.has(char)) {
        out += char;
        continue;
      }
      const mapped = this.SANITIZE_MAP[char];
      if (mapped) {
        out += mapped;
        continue;
      }
      const base = char.normalize('NFKD').replace(/[̀-ͯ]/g, '');
      const baseCp = base.codePointAt(0) ?? 0;
      if (base.length === 1 && base !== char && baseCp >= 32 && baseCp <= 126) {
        out += base;
        continue;
      }
      out += '*';
    }
    return out;
  }
  private static validateCharacters(code: string): string[] {
    const errors: string[] = [];
    const invalidChars = new Set<string>();
    for (const char of code) {
      const codePoint = char.codePointAt(0) || 0;
      const isStandardAscii = codePoint >= 32 && codePoint <= 126;
      const isAllowedControl = char === '\n' || char === '\r' || char === '\t';
      const isExtendedAscii = this.VALID_ASCII_CHARS.has(char);
      if (!isStandardAscii && !isAllowedControl && !isExtendedAscii) { invalidChars.add(char); }
    }
    if (invalidChars.size > 0) {
      const chars = Array.from(invalidChars).slice(0, 10);
      const charList = chars.map(c => `'${c}' (U+${c.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0')})`).join(', ');
      const extra = invalidChars.size > 10 ? ` and ${invalidChars.size - 10} more` : '';
      errors.push(`ASCII art contains invalid characters: ${charList}${extra}`);
    }
    return errors;
  }
  private static validateQuality(code: string): string[] {
    const errors: string[] = [];
    const lines = code.split('\n');
    if (lines.length < 1) { errors.push('ASCII art must have at least 1 line'); }
    const hasContent = /[^\s]/.test(code);
    if (!hasContent) { errors.push('ASCII art must contain non-whitespace characters'); }
    const nonEmptyLines = lines.filter(l => l.trim().length > 0);
    if (nonEmptyLines.length < 3) {
      errors.push(`ASCII art is too minimal (${nonEmptyLines.length} non-empty lines; need at least 3)`);
    }
    const maxWidth = Math.max(...lines.map(l => l.length));
    const height = nonEmptyLines.length;
    if (maxWidth > 0 && height > 0) {
      const ratio = maxWidth / height;
      if (ratio > 20 || ratio < 0.05) {
        errors.push(`ASCII art has extreme aspect ratio (${ratio.toFixed(2)}:1) - may be malformed`);
      }
    }
    return errors;
  }
  static detectASCII(code: string): boolean {
    const trimmed = code.trim();
    const lines = trimmed.split('\n');
    if (lines.length < 2) return false;
    let artChars = 0;
    let codeChars = 0;
    const artPatterns = /[|/\\\-+=*_#@$%&~^:;,.<>{}[\]()`"']+/;
    const codePatterns = /(function|const|let|var|if|for|while|class|import|export|return|=|;|\{|\})/;
    const nearMissGlyphs = new Set([...Object.keys(this.SANITIZE_MAP), ...Object.values(this.SANITIZE_MAP)]);
    for (const line of lines) {
      const hasNearMiss = [...line].some((ch) => nearMissGlyphs.has(ch));
      if (artPatterns.test(line) || hasNearMiss) artChars++;
      if (codePatterns.test(line)) codeChars++;
    }
    return artChars > codeChars * 2;
  }
  static getMinSize(): number { return 50; }
}
