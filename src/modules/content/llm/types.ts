/**
 * LLM provider abstraction. Content generation depends only on this small
 * interface, so the provider (and its configuration) can be swapped without
 * touching generation logic.
 */
export interface LLMProvider {
  readonly name: string;
  /** Complete a chat turn; resolves with the assistant's text content. */
  complete(request: { system: string; user: string }): Promise<string>;
}
