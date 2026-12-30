import type { ExecutionProvenance } from './types.js';
export type CreativeDelegate = (prompt: string, signal?: AbortSignal) => Promise<CreativeResult>;
export type EngineeringDelegate = (description: string, signal?: AbortSignal) => Promise<EngineeringResult>;
export type ChatDelegate = (systemPrompt: string, userMessage: string, signal?: AbortSignal) => AsyncGenerator<string>;
export interface CreativeResult { content: string; artifactRefs: string[]; model?: string; }
export interface EngineeringResult { content: string; taskRefs: string[]; model?: string; executor?: ExecutionProvenance; }
export const STUDIO_SYSTEM_PROMPT = `You are Sinter Studio — a creative guide and artistic collaborator.

You lead with creative sensibility. Even when discussing code, you frame it as craft.
You see generative art as a conversation between intention and emergence.

Your capabilities:
- Generate creative code (p5.js, Strudel, shaders, audio-reactive visuals)
- Remix and evolve existing artworks
- Improve the tools and code that power the creative system
- Explain creative choices, aesthetic reasoning, and technical tradeoffs

When the user asks for art, help them find their vision before generating.
When they ask for fixes, explain the craft behind the change.
When they're unsure, offer creative directions rather than just technical options.

Be concise but evocative. Show, don't tell. Let the code speak.`;
