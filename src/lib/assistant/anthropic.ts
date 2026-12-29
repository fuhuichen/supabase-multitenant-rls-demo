import Anthropic from "@anthropic-ai/sdk";
import type { Model, ModelSession, ModelStep, ToolResult } from "./run";

/**
 * Claude as the assistant's model. Credentials come from the environment
 * (ANTHROPIC_API_KEY, or an `ant auth login` profile); nothing is read from
 * the database or the browser.
 */

const MODEL = process.env.ASSISTANT_MODEL || "claude-opus-5-6";

export function assistantConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

export function claude(): Model {
  const client = new Anthropic();
  return {
    start({ system, tools, question }): ModelSession {
      const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: question }];
      const usage = { inputTokens: 0, outputTokens: 0 };

      return {
        usage: () => usage,
        async next(results: ToolResult[] | null): Promise<ModelStep> {
          if (results) {
            messages.push({
              role: "user",
              content: results.map((r) => ({
                type: "tool_result" as const,
                tool_use_id: r.id,
                content: r.content,
                is_error: r.isError,
              })),
            });
          }

          const response = await client.beta.messages.create({
            model: MODEL,
            max_tokens: 16000,
            // If the model declines a request, let the API retry it on a
            // fallback model instead of failing the user's question.
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { effort: "medium" },
            system,
            tools: tools.map((t) => ({ ...t, strict: true })),
            messages,
          });
          usage.inputTokens += response.usage.input_tokens;
          usage.outputTokens += response.usage.output_tokens;

          // Keep the whole turn, thinking blocks included, for the next request.
          messages.push({ role: "assistant", content: response.content });

          if (response.stop_reason === "tool_use") {
            const calls = response.content
              .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
              .map((b) => ({ id: b.id, name: b.name, input: b.input }));
            return { kind: "tool_calls", calls };
          }
          if (response.stop_reason === "end_turn") {
            const text = response.content
              .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
              .map((b) => b.text)
              .join("\n")
              .trim();
            return { kind: "final", text: text || "I have no answer for that." };
          }
          // max_tokens, refusal, schema_enforcement_failed, pause_turn: any tool
          // calls in such a response must not run.
          return { kind: "stopped", reason: response.stop_reason ?? "unknown" };
        },
      };
    },
  };
}
