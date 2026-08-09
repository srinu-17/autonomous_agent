import type { Db } from "../../db/connection.js";
import { NotFoundError } from "../../lib/errors.js";
import type { Topic, TopicSource, TopicStatus } from "../../types/index.js";

interface TopicRow {
  id: string;
  agent_id: string;
  title: string;
  description: string | null;
  source: TopicSource;
  status: TopicStatus;
  source_url: string | null;
  created_at: string;
}

function toTopic(row: TopicRow): Topic {
  return {
    id: row.id,
    agentId: row.agent_id,
    title: row.title,
    description: row.description,
    source: row.source,
    status: row.status,
    sourceUrl: row.source_url,
    createdAt: row.created_at,
  };
}

const SELECT_COLUMNS = "id, agent_id, title, description, source, status, source_url, created_at";

export interface CreateTopicData {
  id: string;
  agentId: string;
  title: string;
  description: string | null;
  source: TopicSource;
  status: TopicStatus;
  sourceUrl?: string | null;
}

export function createTopic(db: Db, data: CreateTopicData): Topic {
  const row = db
    .prepare(
      `INSERT INTO topics (id, agent_id, title, description, source, status, source_url)
       VALUES (@id, @agentId, @title, @description, @source, @status, @sourceUrl)
       RETURNING ${SELECT_COLUMNS}`,
    )
    .get({ ...data, sourceUrl: data.sourceUrl ?? null }) as TopicRow;
  return toTopic(row);
}

export function getTopicById(db: Db, topicId: string): Topic | null {
  const row = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM topics WHERE id = ?`)
    .get(topicId) as TopicRow | undefined;
  return row ? toTopic(row) : null;
}

export function listTopicsByAgent(db: Db, agentId: string): Topic[] {
  const rows = db
    .prepare(`SELECT ${SELECT_COLUMNS} FROM topics WHERE agent_id = ? ORDER BY created_at DESC`)
    .all(agentId) as TopicRow[];
  return rows.map(toTopic);
}

export function setTopicStatus(db: Db, topicId: string, status: TopicStatus): Topic {
  const row = db
    .prepare(`UPDATE topics SET status = ? WHERE id = ? RETURNING ${SELECT_COLUMNS}`)
    .get(status, topicId) as TopicRow | undefined;
  if (!row) {
    throw new NotFoundError(`Topic not found: ${topicId}`);
  }
  return toTopic(row);
}
