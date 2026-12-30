export function redactUrlCredentials(url: string | undefined): string | undefined {
  if (!url) return url;
  return url.replace(/^(\s*[a-z][a-z0-9+.-]*:\/\/[^:/@\s]*:)([^\s/]*@)/i, '$1***@');
}
