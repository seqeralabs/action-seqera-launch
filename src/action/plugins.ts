import { Effect } from "effect";
import type { SeqeraHttpTransport } from "../api/client.js";
import { LaunchValidationError } from "../errors.js";

// ponytail: reads top-level `plugins { id '...' }` blocks only. Plugins pulled
// in by includeConfig or declared inside a profile are not seen; parse the
// resolved config (nextflow config -flat) if pipelines start doing that.
export function pluginIds(configText: string): string[] {
  const text = configText.replaceAll(/\/\/.*$/gmu, "");
  return [...text.matchAll(/^plugins\s*\{([^}]*)\}/gmu)].flatMap((block) =>
    [...(block[1] ?? "").matchAll(/\bid\s*\(?\s*['"]([^'"]+)['"]/gu)].map((id) => id[1] ?? ""),
  );
}

// Keyed by plugin name, ignoring the @version: a later id replaces an earlier
// one in place, so the action's versions win.
export function mergePlugins(...lists: readonly (readonly string[])[]): string[] {
  const byName = new Map<string, string>();
  for (const id of lists.flat()) {
    byName.set(id.split("@")[0] ?? id, id);
  }
  return [...byName.values()];
}

export function pluginsBlock(ids: readonly string[]): string {
  return `plugins {\n${ids.map((id) => `  id '${id}'`).join("\n")}\n}`;
}

// owner/repo for a GitHub-hosted pipeline, accepting a URL or the short form.
function githubRepo(pipeline: string, serverUrl: string): string | undefined {
  if (/^[\w.-]+\/[\w.-]+$/u.test(pipeline)) {
    return pipeline;
  }
  try {
    const url = new URL(pipeline);
    if (url.host !== "github.com" && url.host !== new URL(serverUrl).host) {
      return undefined;
    }
    const match = /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/u.exec(url.pathname);
    return match === null ? undefined : `${match[1]}/${match[2]}`;
  } catch {
    return undefined;
  }
}

// Fetches the pipeline's nextflow.config at the launch revision (default branch
// when unset). Fails rather than falling back: launching without the repo's
// plugins would drop them, which is the bug this input exists to avoid.
export function fetchPipelineConfig(
  http: SeqeraHttpTransport,
  pipeline: string,
  revision: string | undefined,
  token: string,
) {
  return Effect.gen(function* () {
    const env = process.env;
    const repo = githubRepo(pipeline, env["GITHUB_SERVER_URL"] ?? "https://github.com");
    if (repo === undefined) {
      return yield* new LaunchValidationError({
        message: `plugins needs a GitHub pipeline to read its nextflow.config; got '${pipeline}'`,
      });
    }
    const api = env["GITHUB_API_URL"] ?? "https://api.github.com";
    const ref = revision === undefined ? "" : `?ref=${encodeURIComponent(revision)}`;
    const url = `${api}/repos/${repo}/contents/nextflow.config${ref}`;
    const anonymous = {
      Accept: "application/vnd.github.raw+json",
      "User-Agent": "seqeralabs/action-seqera-launch",
    };
    const headers =
      token.length > 0 ? { ...anonymous, Authorization: `Bearer ${token}` } : anonymous;
    const response = yield* Effect.tryPromise({
      try: () => http.get(url, headers),
      catch: (cause) =>
        new LaunchValidationError({
          message: `Could not read nextflow.config from ${repo}: ${String(cause)}`,
        }),
    });
    const body = yield* Effect.tryPromise({
      try: () => response.readBody(),
      catch: (cause) =>
        new LaunchValidationError({
          message: `Could not read nextflow.config from ${repo}: ${String(cause)}`,
        }),
    });
    const status = response.message.statusCode ?? 0;
    if (status !== 200) {
      return yield* new LaunchValidationError({
        message: `Could not read nextflow.config from ${repo}${ref} (HTTP ${String(status)}); plugins needs it to keep the pipeline's own plugins. Check github-token can read the repository.`,
      });
    }
    return body;
  });
}
