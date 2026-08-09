import { errorMessage } from "../../../lib/errors.js";
import { logger } from "../../../lib/logger.js";
import { fetchJson, mapWithConcurrency } from "../http.js";
import { normalizeSummary, toIsoDate } from "../normalize.js";
import { GITHUB_REPOS, type GitHubRepoConfig } from "../sources.js";
import type { SourceAdapter, TopicCandidate } from "../types.js";

interface GitHubRelease {
  tag_name: string;
  name: string | null;
  html_url: string;
  body: string | null;
  published_at: string | null;
}

const RELEASES_PER_REPO = 5;

/**
 * GitHub releases adapter: new releases of major open-source AI projects are
 * fresh, concrete, linkable topics. Uses the public REST API (no auth token;
 * unauthenticated rate limits are handled as per-repo failures).
 */
export class GithubAdapter implements SourceAdapter {
  readonly id = "github";
  readonly name = "GitHub Releases";
  private readonly log = logger.child("discovery:github");

  constructor(private readonly repos: GitHubRepoConfig[] = GITHUB_REPOS) {}

  async fetchCandidates(): Promise<TopicCandidate[]> {
    let failures = 0;
    let lastError: string | null = null;
    const batches = await mapWithConcurrency(this.repos, 4, async (repo) => {
      try {
        const releases = await fetchJson<GitHubRelease[]>(
          `https://api.github.com/repos/${repo.owner}/${repo.repo}/releases?per_page=${RELEASES_PER_REPO}`,
        );
        return releases.map<TopicCandidate>((release) => ({
          title: release.name?.trim() || `${repo.repo} ${release.tag_name}`,
          summary: normalizeSummary(release.body),
          url: release.html_url,
          sourceId: `github:${repo.id}`,
          sourceName: repo.name,
          publishedAt: toIsoDate(release.published_at),
        }));
      } catch (error) {
        failures += 1;
        lastError = errorMessage(error);
        this.log.warn(`repo failed: ${repo.owner}/${repo.repo}`, { error: lastError });
        return [];
      }
    });
    const candidates = batches.flat();
    // A source that lost every one of its repos is a failed source, not a
    // healthy-but-empty one — surface it so the report is truthful.
    if (this.repos.length > 0 && failures === this.repos.length && candidates.length === 0) {
      throw new Error(`all ${this.repos.length} GitHub repos failed (last error: ${lastError})`);
    }
    return candidates;
  }
}
