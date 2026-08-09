import { z } from "zod";
import { ValidationError } from "./errors.js";

/**
 * Parse+validate `data` against a zod schema, throwing a 400 ValidationError
 * with a human-readable message instead of a raw ZodError.
 */
export function validate<Schema extends z.ZodTypeAny>(
  schema: Schema,
  data: unknown,
): z.output<Schema> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue?.path.join(".") || "input";
    const reason = issue?.message || "Invalid input";
    throw new ValidationError(`Invalid ${where}: ${reason}`);
  }
  return result.data;
}
