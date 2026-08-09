import { env } from "../config/env.js";

export type LogLevel = "debug" | "info" | "warn" | "error";

function levelRank(level: LogLevel): number {
  switch (level) {
    case "debug":
      return 10;
    case "info":
      return 20;
    case "warn":
      return 30;
    case "error":
      return 40;
  }
}

type LogMeta = Record<string, unknown>;

/**
 * Minimal leveled logger. Output is human-readable lines with ISO timestamps;
 * JSON metadata is appended for machines/tools. Wired to LOG_LEVEL at boot.
 */
export class Logger {
  constructor(
    private readonly level: LogLevel = env.LOG_LEVEL,
    private readonly scope = "app",
  ) {}

  child(scope: string): Logger {
    return new Logger(this.level, scope);
  }

  debug(message: string, meta?: LogMeta): void {
    this.write("debug", message, meta);
  }

  info(message: string, meta?: LogMeta): void {
    this.write("info", message, meta);
  }

  warn(message: string, meta?: LogMeta): void {
    this.write("warn", message, meta);
  }

  error(message: string, meta?: LogMeta): void {
    this.write("error", message, meta);
  }

  private write(level: LogLevel, message: string, meta?: LogMeta): void {
    if (levelRank(level) < levelRank(this.level)) return;
    const timestamp = new Date().toISOString();
    const suffix =
      meta && Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : "";
    const line = `[${timestamp}] [${level.toUpperCase()}] [${this.scope}] ${message}${suffix}`;
    if (level === "debug" || level === "info") {
      console.log(line);
    } else {
      console.error(line);
    }
  }
}

export const logger = new Logger();
