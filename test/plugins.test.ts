import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Effect, Exit } from "effect";
import { mergePlugins, pluginIds, pluginsBlock } from "../src/action/plugins.js";
import { runAction } from "../src/action/run.js";
import { MockHttpClient, MockHttpResponse } from "./helpers/mock-http.js";

const REPO_CONFIG = `
params.input = null // plugins { id 'not-me' }
plugins {
  id 'nf-schema@2.7.2' // validation
  id "nf-prov@1.2.0"
}
profiles {
  test {
    plugins { id 'nf-profile-only' }
  }
}
`;

describe("plugin merging", () => {
  it("reads top-level plugin ids and ignores comments and profiles", () => {
    expect(pluginIds(REPO_CONFIG)).toEqual(["nf-schema@2.7.2", "nf-prov@1.2.0"]);
    expect(pluginIds("plugins { id 'nf-slack' }")).toEqual(["nf-slack"]);
  });

  it("keeps order and lets a later version of the same plugin win", () => {
    expect(
      mergePlugins(["nf-schema@2.7.2", "nf-prov@1.2.0"], ["nf-slack@0.5.0", "nf-schema@3.0.0"]),
    ).toEqual(["nf-schema@3.0.0", "nf-prov@1.2.0", "nf-slack@0.5.0"]);
  });

  it("writes one plugins block", () => {
    expect(pluginsBlock(["a@1", "b"])).toBe("plugins {\n  id 'a@1'\n  id 'b'\n}");
  });
});

describe("runAction with plugins", () => {
  const env = {
    "INPUT_ACCESS-TOKEN": "token",
    "INPUT_API-ENDPOINT": "https://api.example.com",
    "INPUT_COMPUTE-ENV-ID": "ce-1",
    "INPUT_WORK-DIR": "s3://work",
    INPUT_PIPELINE: "https://github.com/org/repo",
    INPUT_REVISION: "abc123",
    "INPUT_NEXTFLOW-CONFIG": "slack { enabled = true }",
    INPUT_PLUGINS: "nf-slack@0.5.0",
    "INPUT_GITHUB-TOKEN": "gh-token",
    INPUT_WAIT: "none",
    GITHUB_API_URL: "https://api.github.com",
  };
  const previous = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const [key, value] of Object.entries(env)) {
      previous.set(key, process.env[key]);
      process.env[key] = value;
    }
  });

  afterEach(() => {
    for (const [key, value] of previous) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    previous.clear();
  });

  function fixture(configStatus: number) {
    const launches: { launch: { configText?: string } }[] = [];
    const fetched: string[] = [];
    const http = new MockHttpClient()
      .when("api.github.com", (url) => {
        fetched.push(url);
        return new MockHttpResponse({ statusCode: configStatus, headers: {} }, REPO_CONFIG);
      })
      .when("/workflow/launch", (_url, _method, body) => {
        launches.push(JSON.parse(body ?? "{}"));
        return new MockHttpResponse({ statusCode: 200, headers: {} }, '{"workflowId":"wf-1"}');
      })
      .when(
        "/workflow/wf-1",
        () =>
          new MockHttpResponse(
            { statusCode: 200, headers: {} },
            '{"workflow":{"id":"wf-1","status":"SUBMITTED"}}',
          ),
      );
    return { http, launches, fetched };
  }

  it("appends the repo's plugins and the input's at the launch revision", async () => {
    const { http, launches, fetched } = fixture(200);
    await Effect.runPromise(runAction(http));
    expect(fetched).toEqual([
      "https://api.github.com/repos/org/repo/contents/nextflow.config?ref=abc123",
    ]);
    expect(launches[0]?.launch.configText).toBe(
      "slack { enabled = true }\nplugins {\n  id 'nf-schema@2.7.2'\n  id 'nf-prov@1.2.0'\n  id 'nf-slack@0.5.0'\n}",
    );
  });

  it("fails without launching when the repo config cannot be read", async () => {
    const { http, launches } = fixture(404);
    const exit = await Effect.runPromiseExit(runAction(http));
    expect(Exit.isFailure(exit)).toBe(true);
    expect(launches).toEqual([]);
  });
});
