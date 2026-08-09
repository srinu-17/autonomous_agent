import type { Db } from "../../db/connection.js";
import { NotFoundError } from "../../lib/errors.js";
import type { Post, PostStatus } from "../../types/index.js";

/** Row as stored; body/rationale/sources map into the contract Post shape. */
interface PostRow {
  id: string;
  created_at: string;
  body: string;
  rationale: string | null;
  sources: string;
}

function toPost(row: PostRow): Post {
  return {
    id: row.id,
    createdAt: row.created_at,
    text: row.body,
    rationale: row.rationale,
    sources: JSON.parse(row.sources) as string[],
  };
}

const SELECT_COLUMNS = "id, created_at, body, rationale, sources";

export interface CreatePostData {
  id: string;
  agentId: string;
  topicId: string | null;
  title: string;
  body: string;
  status: PostStatus;
  scheduledFor: string | null;
  rationale?: string | null;
  sources?: string[];
}

export function createPost(db: Db, data: CreatePostData): Post {
  const row = db
    .prepare(
      `INSERT INTO posts (id, agent_id, topic_id, title, body, status, scheduled_for, rationale, sources)
       VALUES (@id, @agentId, @topicId, @title, @body, @status, @scheduledFor, @rationale, @sources)
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get({
      id: data.id,
      agentId: data.agentId,
      topicId: data.topicId,
      title: data.title,
      body: data.body,
      status: data.status,
      scheduledFor: data.scheduledFor,
      rationale: data.rationale ?? null,
      sources: JSON.stringify(data.sources ?? []),
    }) as PostRow;
  return toPost(row);
}

export interface ListPostsOptions {
  status?: PostStatus;
  limit?: number;
}

/** Feed query: newest first, optional status filter, limit clamped to 1..200. */
export function listPostsByAgent(
  db: Db,
  agentId: string,
  options: ListPostsOptions = {},
): Post[] {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const rows = db
    .prepare(
      `SELECT ${SELECT_COLUMNS}
       FROM posts
       WHERE agent_id = ? ${options.status ? "AND status = ?" : ""}
       ORDER BY created_at DESC
       LIMIT ?`,
    )
    .all(options.status ? [agentId, options.status, limit] : [agentId, limit]) as PostRow[];
  return rows.map(toPost);
}

/** Titles of an agent's recent posts, newest first — used for novelty checks. */
export function listRecentPostTitles(
  db: Db,
  agentId: string,
  limit = 20,
): string[] {
  const clamped = Math.min(Math.max(limit, 1), 200);
  const rows = db
    .prepare(
      `SELECT title FROM posts WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .all(agentId, clamped) as Array<{ title: string }>;
  return rows.map((row) => row.title);
}

/** Full stored row — used internally by the publishing layer (not the API). */
interface PostRecordRow {
  id: string;
  agent_id: string;
  topic_id: string | null;
  title: string;
  body: string;
  status: PostStatus;
  scheduled_for: string | null;
  published_at: string | null;
  rationale: string | null;
  sources: string;
  created_at: string;
  updated_at: string;
}

/** Full post record as stored, for internal publishing operations. */
export interface PostRecord {
  id: string;
  agentId: string;
  topicId: string | null;
  title: string;
  body: string;
  status: PostStatus;
  scheduledFor: string | null;
  publishedAt: string | null;
  rationale: string | null;
  sources: string[];
  createdAt: string;
  updatedAt: string;
}

function toPostRecord(row: PostRecordRow): PostRecord {
  return {
    id: row.id,
    agentId: row.agent_id,
    topicId: row.topic_id,
    title: row.title,
    body: row.body,
    status: row.status,
    scheduledFor: row.scheduled_for,
    publishedAt: row.published_at,
    rationale: row.rationale,
    sources: JSON.parse(row.sources) as string[],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_RECORD_COLUMNS =
  "id, agent_id, topic_id, title, body, status, scheduled_for, published_at, rationale, sources, created_at, updated_at";

/** Fetch a post's full stored record (publishing layer reads). */
export function getPostRecord(db: Db, postId: string): PostRecord | null {
  const row = db
    .prepare(`SELECT ${SELECT_RECORD_COLUMNS} FROM posts WHERE id = ?`)
    .get(postId) as PostRecordRow | undefined;
  return row ? toPostRecord(row) : null;
}

/**
 * Flip a post's status (e.g. draft → published). Returns the contract-shaped
 * Post; throws NotFoundError when the post does not exist.
 */
export function setPostStatus(
  db: Db,
  postId: string,
  status: PostStatus,
  publishedAt: string | null = null,
): Post {
  const row = db
    .prepare(
      `UPDATE posts
       SET status = @status,
           published_at = COALESCE(@publishedAt, published_at),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = @postId
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get({ postId, status, publishedAt }) as PostRow | undefined;
  if (!row) {
    throw new NotFoundError(`Post not found: ${postId}`);
  }
  return toPost(row);
}
