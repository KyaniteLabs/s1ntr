/**
 * Integration tests for chat input handling
 * Phase 2: Chat Integration - End-to-End Input Flow
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConversationManager } from '../../src/conversation/ConversationManager.js';
import { RalphLoop } from '../../src/core/RalphLoop.js';

// Mock RalphLoop to avoid requiring LLM configuration in tests
vi.mock('../../src/core/RalphLoop.js', () => ({
  RalphLoop: {
    run: vi.fn().mockResolvedValue({
      code: '// mock code',
      iterations: 1,
      completed: true,
      reason: 'test',
      timestamp: new Date().toISOString(),
      duration: 100,
      finalScore: 0.7
    })
  }
}));

async function sendInput(manager: ConversationManager, input: string) {
  if (!manager.currentSession) manager.startNewSession();
  return manager.processUserMessage(input);
}

describe('Chat Input Integration', () => {
  describe('End-to-end interview flow', () => {
    it('should complete full interview from greeting to generating', async () => {
      const manager = new ConversationManager();

      // Start the conversation
      manager.startNewSession();

      // Greeting phase
      let response = await sendInput(manager, 'I want to create a p5.js sketch');
      expect(response.nextPhase).toBe('discovery');

      // Discovery phase - context
      response = await sendInput(manager, 'Web background for portfolio');
      expect(response.message).toContain('mood');

      // Discovery phase - mood
      response = await sendInput(manager, 'Meditative and calming');
      expect(response.message).toContain('references');

      // Discovery phase - references
      response = await sendInput(manager, 'Tyler Hobbs and similar generative artists');
      expect(response.message).toContain('constraints');

      // Discovery phase - constraints
      response = await sendInput(manager, 'Must run at 60fps, keep file size under 100KB');
      expect(response.message).toContain('voice');

      // Discovery phase - audio preference
      response = await sendInput(manager, 'No audio needed');
      expect(response.message).toContain('aesthetic');

      // Discovery phase - aesthetic preset
      response = await sendInput(manager, 'Cinematic');
      expect(response.nextPhase).toBe('confirm');

      // Confirm phase
      response = await sendInput(manager, 'Yes, generate!');
      expect(response.nextPhase).toBe('generating');
      expect(response.type).toBe('generating');

      // Verify all messages were stored
      const session = manager.sessionHistory[0];
      expect(session.messages).toHaveLength(17); // 8 user + 8 assistant + 1 system (generation complete)

      // Verify interview phase
      expect(manager.interviewPhase).toBe('generating');
    });

    it('should handle partial interview with some optional answers skipped', async () => {
      const manager = new ConversationManager();

      manager.startNewSession();

      // Answer only required questions
      await sendInput(manager, 'Create shader art');
      await sendInput(manager, 'Installation piece');
      await sendInput(manager, 'Dreamy');
      await sendInput(manager, 'No, text only');
      await sendInput(manager, 'Surprise me');
      await sendInput(manager, 'No audio');
      await sendInput(manager, 'Vibrant');
      // Should still reach confirm phase
      expect(manager.interviewPhase).toBe('confirm');
    });

    it('should build creative brief from interview answers', async () => {
      const manager = new ConversationManager();

      manager.startNewSession();

      // Complete interview
      await sendInput(manager, 'I want to create three.js abstract art');
      await sendInput(manager, 'Interactive web experience');
      await sendInput(manager, 'Energetic and dynamic');
      await sendInput(manager, 'TeamLab, Refik Anadol');
      await sendInput(manager, 'Must support mobile devices');
      await sendInput(manager, 'No, text only');
      await sendInput(manager, 'Surprise me');

      // Answer audioPreference
      await sendInput(manager, 'No, text only');
      // Answer aestheticPreset
      await sendInput(manager, 'Surprise me');

      // Build brief
      const brief = manager.buildCreativeBrief();

      expect(brief.intent).toBe('I want to create three.js abstract art');
      expect(brief.context).toBe('Interactive web experience');
      expect(brief.mood).toBe('Energetic and dynamic');
      // References are stored as string in interview, not parsed yet
      expect(brief.constraints).toContain('Must support mobile devices');
    });
  });

  describe('conversation manager integration', () => {
    it('should route input through to ConversationManager', async () => {
      const manager = new ConversationManager();

      await sendInput(manager, 'I want to create art');

      // Verify manager received and processed the input
      expect(manager.sessionHistory).toHaveLength(1);
      expect(manager.sessionHistory[0].messages).toHaveLength(2);
    });

    it('should maintain conversation state across multiple inputs', async () => {
      const manager = new ConversationManager();

      await sendInput(manager, 'First message');
      await sendInput(manager, 'Web background');
      await sendInput(manager, 'Meditative');

      expect(manager.sessionHistory[0].messages).toHaveLength(6);
      expect(manager.interviewPhase).toBe('discovery');
    });
  });

  describe('Message persistence', () => {
    it('should preserve all messages with correct roles', async () => {
      const manager = new ConversationManager();

      await sendInput(manager, 'Test');
      await sendInput(manager, 'Another test');

      const messages = manager.sessionHistory[0].messages;

      expect(messages[0].role).toBe('user');
      expect(messages[1].role).toBe('assistant');
      expect(messages[2].role).toBe('user');
      expect(messages[3].role).toBe('assistant');
    });

    it('should include unique IDs for all messages', async () => {
      const manager = new ConversationManager();

      await sendInput(manager, 'Message 1');
      await sendInput(manager, 'Message 2');

      const messages = manager.sessionHistory[0].messages;
      const ids = new Set(messages.map(m => m.id));

      expect(ids.size).toBe(4); // All unique
    });

    it('should timestamp all messages', async () => {
      const manager = new ConversationManager();

      await sendInput(manager, 'Timestamp test');

      const messages = manager.sessionHistory[0].messages;

      messages.forEach(msg => {
        expect(msg.timestamp).toBeInstanceOf(Date);
      });
    });
  });

  describe('Error handling', () => {
    it('should handle empty input gracefully', async () => {
      const manager = new ConversationManager();

      await expect(sendInput(manager, '')).resolves.not.toThrow();
    });

    it('should handle whitespace input', async () => {
      const manager = new ConversationManager();

      await expect(sendInput(manager, '   \n\t  ')).resolves.not.toThrow();
    });

    it('should handle very long input', async () => {
      const manager = new ConversationManager();

      const longInput = 'a'.repeat(10000);

      await expect(sendInput(manager, longInput)).resolves.not.toThrow();
      expect(manager.sessionHistory[0].messages[0].content).toBe(longInput);
    });
  });
});
