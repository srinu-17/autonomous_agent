import { getDb, type Db } from "../../db/connection.js";
import { newId } from "../../lib/ids.js";
import type { Topic } from "../../types/index.js";
import { discoveryService } from "../discovery/discovery.service.js";
import type { DiscoveryReport } from "../discovery/types.js";
import { createTopic, listTopicsByAgent } from "./topic.repository.js";

export interface CreateTopicInput {
  agentId: string;
  title: string;
  description?: string;
}

/**
 * Topic discovery + management. Manual topic creation and live discovery
 * (AI-blog RSS, arXiv, GitHub releases, Hacker News — via the discovery
 * module) are both supported.
 */
export class TopicService {
  constructor(private readonly db: Db = getDb()) {}

  create(input: CreateTopicInput): Topic {
    return createTopic(this.db, {
      id: newId("top"),
      agentId: input.agentId,
      title: input.title,
      description: input.description ?? null,
      source: "manual",
      status: "discovered",
    });
  }

  listByAgent(agentId: string): Topic[] {
    return listTopicsByAgent(this.db, agentId);
  }

  /**
   * Discover fresh topics from live sources (AI blog RSS, arXiv, GitHub
   * releases, Hacker News). Runs the discovery pipeline, persists new topics
   * with source='discovery', and reports per-source results.
   */
  discover(agentId: string): Promise<DiscoveryReport> {
    return discoveryService.discover(agentId);
  }
}

export const topicService = new TopicService();
