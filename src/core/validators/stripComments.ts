import { scanJsCommentsAndStrings } from './types.js';

export function stripComments(code: string): string {
  return scanJsCommentsAndStrings(code, {
    blankStrings: false,
    allowSingleLineHtmlOpenComment: true,
  });
}
