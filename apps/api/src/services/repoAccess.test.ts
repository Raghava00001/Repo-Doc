import { beforeEach, describe, expect, it, vi } from "vitest";

const reposGet = vi.fn();
vi.mock("@octokit/rest", () => ({
  Octokit: vi.fn().mockImplementation(function (this: { auth?: string }, opts: { auth?: string }) {
    return { auth: opts.auth, repos: { get: reposGet } };
  })
}));

const { assertRepositoryAccess } = await import("./repoIngestion.js");
const { Octokit } = await import("@octokit/rest");

describe("assertRepositoryAccess", () => {
  beforeEach(() => {
    reposGet.mockReset();
    vi.mocked(Octokit).mockClear();
  });

  it("allows public repositories without a user token", async () => {
    reposGet.mockResolvedValue({ data: { private: false } });
    await expect(assertRepositoryAccess("https://github.com/acme/public", {})).resolves.toMatchObject({ private: false });
  });

  it("refuses private repositories reached through the shared server token", async () => {
    reposGet.mockResolvedValue({ data: { private: true } });
    await expect(assertRepositoryAccess("https://github.com/acme/secret", {})).rejects.toMatchObject({ status: 403 });
  });

  it("allows private repositories with the user's own token, and uses that token", async () => {
    reposGet.mockResolvedValue({ data: { private: true } });
    await expect(assertRepositoryAccess("https://github.com/acme/secret", { userToken: "ghp_user" })).resolves.toBeTruthy();
    expect(vi.mocked(Octokit).mock.calls[0][0]).toMatchObject({ auth: "ghp_user" });
  });

  it("reports an exhausted rate limit at once, with when to try again", async () => {
    const reset = String(Math.floor(Date.now() / 1000) + 20 * 60);
    reposGet.mockRejectedValue(Object.assign(new Error("API rate limit exceeded"), { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset } }));
    await expect(assertRepositoryAccess("https://github.com/acme/public", {})).rejects.toMatchObject({
      status: 429,
      message: expect.stringMatching(/rate limit.*about 20 minutes/i)
    });
    expect(reposGet).toHaveBeenCalledTimes(1);
  });

  it("names controls that exist in the app, not a Settings page", async () => {
    reposGet.mockRejectedValue(Object.assign(new Error("Bad credentials"), { status: 401 }));
    await expect(assertRepositoryAccess("https://github.com/acme/x", { userToken: "old" })).rejects.toMatchObject({ message: expect.stringMatching(/Replace GitHub token/) });
  });

  it("turns GitHub 404s into a helpful 404", async () => {
    reposGet.mockRejectedValue(Object.assign(new Error("Not Found"), { status: 404 }));
    await expect(assertRepositoryAccess("https://github.com/acme/missing", {})).rejects.toMatchObject({
      status: 404,
      message: expect.stringMatching(/private.*token/i)
    });
  });
});
