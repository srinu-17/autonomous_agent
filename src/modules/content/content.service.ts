import { getDb, type Db } from "../../db/connection.js";
import {
  errorMessage,
  NotImplementedError,
  NotFoundError,
  ValidationError,
} from "../../lib/errors.js";
import type { Post } from "../../types/index.js";
import { getPersonaByAgentId } from "../persona/persona.repository.js";
import {
  publishingService,
  type PublishingService,
} from "../publishing/publishing.service.js";
import { getTopicById, setTopicStatus } from "../topic/topic.repository.js";
import { createLlmProvider } from "./llm/registry.js";
import type { LLMProvider } from "./llm/types.js";
import { parseGenerationOutput } from "./parse.js";
import { buildGenerationPrompt } from "./prompt.js";

export interface CreateDraftInput {
  agentId: string;
  title: string;
  body: string;
  topicId?: string | null;
  rationale?: string | null;
  sources?: string[];
}

/**
 * Persona-aware content generation. Generates a post ONLY from a topic the
 * editorial engine marked 'selected', using the agent's persona (name,
 * domain, tone) as the voice. The module is independent of discovery and
 * editorial logic — it reads topics/personas, calls the configured LLM
 * provider, and persists exclusively through the publishing layer. The
 * default publishing service shares the app's DB singleton (getDb()); pass
 * explicit constructor arguments when wiring alternative databases or in
 * tests.
 */
export class ContentService {
  constructor(
    private readonly db: Db = getDb(),
    private readonly provider: LLMProvider | null = createLlmProvider(),
    private readonly publishing: PublishingService = publishingService,
  ) {}

  /** Manual draft recording — persistence still goes through publishing. */
  recordDraft(input: CreateDraftInput): Post {
    return this.publishing.publishDraft({
      agentId: input.agentId,
      topicId: input.topicId ?? null,
      title: input.title,
      text: input.body,
      rationale: input.rationale ?? null,
      sources: input.sources ?? [],
    });
  }

  /**
   * Generate a post for a selected topic and persist it via the publishing
   * layer. Returns the persisted post (which carries text, rationale, and
   * the preserved source URL).
   */
  async generate(agentId: string, topicId: string): Promise<Post> {
    const topic = getTopicById(this.db, topicId);
    if (!topic || topic.agentId !== agentId) {
      throw new NotFoundError(`Topic not found: ${topicId}`);
    }
    if (topic.status !== "selected") {
      throw new ValidationError(
        `Topic ${topicId} is not selected for generation (status: ${topic.status})`,
      );
    }
    const persona = getPersonaByAgentId(this.db, agentId);
    if (!persona) {
      throw new NotFoundError(`Persona not found for agent: ${agentId}`);
    }
    if (!this.provider) {
      throw new NotImplementedError(
        "LLM provider not configured (set LLM_PROVIDER and LLM_API_KEY in .env)",
      );
    }

    const { system, user } = buildGenerationPrompt(persona, topic);
    let raw: string;
    try {
      raw = await this.provider.complete({ system, user });
    } catch (error) {
      throw new Error(
        `Failed to generate for topic ${topic.id} (${topic.title}): ${errorMessage(error)}`,
      );
    }
    const output = parseGenerationOutput(raw, topic);

    // Sources are the topic's preserved source URL — never invented by the model.
    const sources = topic.sourceUrl ? [topic.sourceUrl] : [];

    // Persist ONLY through the publishing layer — generation never writes posts.
    const post = this.publishing.publishDraft({
      agentId,
      topicId: topic.id,
      title: topic.title,
      text: output.text,
      rationale: output.rationale,
      sources,
    });

    // The topic has been written; retire it so it can never be generated twice.
    setTopicStatus(this.db, topic.id, "used");
    return post;
  }
}

export const contentService = new ContentService();
