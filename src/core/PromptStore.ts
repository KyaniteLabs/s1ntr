export class PromptStore {
  static load(prompt: string): string {
    if (typeof prompt !== 'string') { return ''; }
    return prompt;
  }
  static injectContext(prompt: string, context: unknown): string {
    if (typeof prompt !== 'string') { return ''; }
    const contextString = String(context);
    let result = prompt;
    if (result.includes('{{context}}')) { result = result.replaceAll('{{context}}', contextString); } else if (result.includes('{context}')) { result = result.replaceAll('{context}', contextString); } else if (result.includes('<context>')) { result = result.replaceAll('<context>', contextString); }
    return result;
  }
}