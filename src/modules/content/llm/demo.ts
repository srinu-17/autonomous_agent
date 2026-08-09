import type { LLMProvider } from "./types.js";

export class DemoProvider implements LLMProvider {
  readonly name = "demo";

  async complete(request: { system: string; user: string }): Promise<string> {
    const topicMatch = request.user.match(/Topic:\s*([^\n]+)/i);
    const topicTitle = topicMatch?.[1]?.trim() || "Autonomous AI Innovation";

    const text = `Key Insights on "${topicTitle}": Recent developments highlight major advances in autonomous agent capabilities, real-time topic discovery, and deterministic decision pipelines. Integrating persistent memory ensures continuity across execution cycles while avoiding redundant coverage.`;
    
    const rationale = `Selected for strong domain alignment and high significance. Provides actionable insights for AI & cybersecurity practitioners.`;

    return JSON.stringify({ text, rationale });
  }
}
