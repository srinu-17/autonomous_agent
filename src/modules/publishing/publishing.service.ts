import { getDb, type Db } from "../../db/connection.js";
import { NotFoundError, ValidationError } from "../../lib/errors.js";
import { newId } from "../../lib/ids.js";
import type { Post } from "../../types/index.js";
import {
  createPost,
  getPostRecord,
  setPostStatus,
} from "../content/post.repository.js";

export interface PublishDraftInput {
  agentId: string;
  topicId: string | null;
  title: string;
  text: string;
  rationale: string | null;
  sources: string[];
}

/**
 * Publishing / feed. This module is the ONLY writer of posts for the content
 * pipeline: generated posts enter the feed here as drafts, and publish() will
 * later flip them to 'published' against an output channel.
 */
export class PublishingService {
  constructor(private readonly db: Db = getDb()) {}

  /** Persist a generated post as a draft (status 'draft' until published). */
  publishDraft(input: PublishDraftInput): Post {
    return createPost(this.db, {
      id: newId("pst"),
      agentId: input.agentId,
      topicId: input.topicId,
      title: input.title,
      body: input.text,
      status: "draft",
      scheduledFor: null,
      rationale: input.rationale,
      sources: input.sources,
    });
  }

  /**
   * Publish a post: validate it (non-empty body) and flip it to 'published'
   * in the agent's feed, which is the output channel. Invalid posts are
   * rejected with a ValidationError and stay unpublished.
   */
  publish(postId: string): Post {
    const post = getPostRecord(this.db, postId);
    if (!post) {
      throw new NotFoundError(`Post not found: ${postId}`);
    }
    if (!post.body.trim()) {
      throw new ValidationError(
        `Post ${postId} has no body text and cannot be published`,
      );
    }
    return setPostStatus(this.db, postId, "published", new Date().toISOString());
  }
}

export const publishingService = new PublishingService();
