import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

/** The better-sqlite3 database instance type, for repo signatures. */
export type Db = Database.Database;

let db: Db | null = null;

/**
 * Lazily-opened singleton SQLite connection. Creates the parent directory of
 * the DB file if needed and enables WAL + foreign keys on first open.
 */
export function getDb(): Db {
  if (db) return db;
  mkdirSync(dirname(env.DATABASE_PATH), { recursive: true });
  db = new Database(env.DATABASE_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  logger.info("Database connected", { path: env.DATABASE_PATH });
  return db;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
    logger.info("Database closed");
  }
}
