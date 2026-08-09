/**
 * Application error hierarchy. All known failure modes extend AppError so the
 * HTTP error middleware can map them to structured JSON responses.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 500, code = "INTERNAL_ERROR") {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Resource not found") {
    super(message, 404, "NOT_FOUND");
  }
}

export class ValidationError extends AppError {
  constructor(message: string, code = "VALIDATION_ERROR") {
    super(message, 400, code);
  }
}

export class NotImplementedError extends AppError {
  constructor(feature: string) {
    super(`Not implemented yet: ${feature}`, 501, "NOT_IMPLEMENTED");
  }
}

/** Safely extract a human-readable message from any thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
