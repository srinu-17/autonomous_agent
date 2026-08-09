import type { ErrorRequestHandler } from "express";
import { AppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";

/**
 * Final error handler. AppError subclasses map to their own status codes;
 * body-parser failures (e.g. malformed JSON) become 400; anything else is a
 * 500 with a safe, generic message (details go to logs).
 */
export function errorHandler(): ErrorRequestHandler {
  return (err, req, res, _next) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: { code: err.code, message: err.message },
      });
      return;
    }

    if ((err as { type?: unknown }).type === "entity.parse.failed") {
      logger.warn("Malformed request body", { path: req.originalUrl });
      res.status(400).json({
        error: { code: "INVALID_JSON", message: "Malformed JSON request body" },
      });
      return;
    }

    logger.error("Unhandled error", {
      path: req.originalUrl,
      message: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Internal server error" },
    });
  };
}
