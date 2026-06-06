import type { LlmGenerateOpts, LlmProviderInstance, LlmUsage } from "./types.js";

/**
 * "Claude copy" provider — a non-generating placeholder. Unlike the headless
 * `claude-code` provider (which spawns `claude -p`), this one produces a
 * copy-paste command the user runs in their OWN interactive Claude Code (CLI or
 * desktop), where the scribe MCP + KB skills run at full quality. The renderer
 * detects `provider === "claude-code-handoff"` and opens the handoff dialog
 * instead of calling generate(); this stub only exists so `getActiveProvider`
 * stays exhaustive and any accidental generate() call fails loudly rather than
 * silently producing nothing.
 */
export class ClaudeCodeHandoffNotGeneratableError extends Error {
  constructor() {
    super(
      'The "Claude copy" provider does not generate notes in-app — use the copy-command handoff dialog.',
    );
    this.name = "ClaudeCodeHandoffNotGeneratableError";
  }
}

export function createClaudeCodeHandoffProvider(): LlmProviderInstance {
  return {
    kind: "claude-code-handoff",
    label: "claude · copy",
    labelFor() {
      return "claude · copy";
    },
    agentMode: "none",
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    async generate(
      _opts: LlmGenerateOpts,
    ): Promise<{ raw: string; usage?: LlmUsage }> {
      throw new ClaudeCodeHandoffNotGeneratableError();
    },
  };
}
