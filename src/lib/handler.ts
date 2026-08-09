import type { NextFunction, Request, RequestHandler, Response } from "express";

type AsyncRoute = (req: Request, res: Response, next: NextFunction) => unknown;

/**
 * Wrap an async/possibly-throwing route handler so rejected promises are
 * forwarded to the Express error middleware (works on both v4 and v5).
 */
export function handler(fn: AsyncRoute): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
