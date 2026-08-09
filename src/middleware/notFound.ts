import type { RequestHandler } from "express";

/** JSON 404 for unknown routes. */
export function notFoundHandler(): RequestHandler {
  return (_req, res) => {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "Route not found" },
    });
  };
}
