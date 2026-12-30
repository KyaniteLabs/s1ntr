export function scriptSafe(js: string): string {
  const safe = js.replace(/<\/script/gi, '<\\/script');
  return /<!--[\s\S]*<script/i.test(safe) ? safe.replace(/<!--/g, '<\\!--') : safe;
}
export function scriptString(text: string): string {
  return JSON.stringify(text).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
