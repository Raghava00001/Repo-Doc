import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Api from "./lib/api";

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof Api>();
  return {
    ...actual,
    getCurrentUser: vi.fn(),
    logout: vi.fn(),
    fetchImpact: vi.fn(),
    startRepositoryIndex: vi.fn(),
    getIndexJob: vi.fn(),
    listRepositories: vi.fn(),
    getLatestAnalysis: vi.fn(),
    fetchAnalysisFiles: vi.fn()
  };
});

const api = await import("./lib/api");
const { App } = await import("./App");
const { DEMO_REPOS } = await import("./lib/demos");

const user: Api.User = { id: "u1", email: "dev@example.com", name: "Dev", role: "member", hasGithubToken: false };

beforeEach(() => {
  vi.mocked(api.getCurrentUser).mockReset().mockResolvedValue(null);
  vi.mocked(api.fetchImpact).mockReset();
  vi.mocked(api.listRepositories).mockReset().mockResolvedValue({ repositories: [] });
  vi.mocked(api.logout).mockReset().mockResolvedValue(undefined);
  vi.mocked(api.getIndexJob).mockReset();
  vi.mocked(api.getLatestAnalysis).mockReset();
  // Skip the onboarding tour in tests
  localStorage.setItem("repodoctor-seen-tour", "true");
});

describe("App", () => {
  it("shows the sign-in form when there is no session and clears the legacy token", async () => {
    localStorage.setItem("repo-doctor-auth", JSON.stringify({ token: "old" }));
    render(<App />);
    expect(await screen.findByText("Sign in to index repositories")).toBeTruthy();
    expect(localStorage.getItem("repo-doctor-auth")).toBeNull();
    expect((screen.getByRole("button", { name: /analyze/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("restores a cookie session and shows the GitHub token state", async () => {
    vi.mocked(api.getCurrentUser).mockResolvedValue(user);
    render(<App />);
    expect(await screen.findByText("dev@example.com")).toBeTruthy();
    expect(screen.getByText("Public repositories only")).toBeTruthy();
    expect(screen.getByRole("button", { name: /add github token/i })).toBeTruthy();
  });

  it("switches demo repositories and opens demo impact without calling the API", async () => {
    render(<App />);
    await userEvent.click(screen.getByRole("button", { name: "Actix Ledger (Rust)" }));
    expect(screen.getByText(/Loaded demo repository: Actix Ledger/)).toBeTruthy();

    const entry = screen.getAllByRole("button", { name: /src\/main\.rs/ })[0];
    await userEvent.click(entry);
    expect(await screen.findByRole("complementary", { name: "Impact analysis" })).toBeTruthy();
    expect(api.fetchImpact).not.toHaveBeenCalled();
  });

  it("shows an error instead of fake numbers when real impact analysis fails", async () => {
    vi.mocked(api.getCurrentUser).mockResolvedValue(user);
    vi.mocked(api.fetchImpact).mockRejectedValue(new Error("File is not part of this repository index"));

    render(<App />);
    await screen.findByText("dev@example.com");

    // Load a "real" analysis by simulating a completed index.
    vi.mocked(api.getIndexJob).mockResolvedValue({ job: { id: "j1", repositoryId: "r1", status: "ready" } });
    const demoAnalysis = DEMO_REPOS[0].analysis;
    // Resolve after a delay, like a real network call: the dashboard must still switch to it.
    vi.mocked(api.getLatestAnalysis).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ analysis: { ...demoAnalysis, id: "real_1", projectSummary: "Freshly indexed repo" } }), 50))
    );
    vi.mocked(api.fetchAnalysisFiles).mockResolvedValue({ files: [], manifests: [], importGraph: { "src/a.ts": ["src/b.ts"] } });
    vi.mocked(api.startRepositoryIndex).mockResolvedValue({ repository: { id: "r1" }, job: { id: "j1", repositoryId: "r1", status: "queued" } });

    await userEvent.click(screen.getByRole("button", { name: /analyze/i }));
    await waitFor(() => expect(api.getLatestAnalysis).toHaveBeenCalled(), { timeout: 4000 });
    await screen.findByText(/Analysis ready/);
    expect(await screen.findByText("Freshly indexed repo")).toBeTruthy();

    const evidence = document.getElementById("evidence")!;
    await userEvent.click(within(evidence).getAllByRole("button")[0]);

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("File is not part of this repository index")).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Impact analysis" })).toBeNull();
  });
});

describe("App with an indexed repository", () => {
  const repository: Api.RepositorySummary = { id: "r1", name: "acme/secret", url: "https://github.com/acme/secret", jobs: [{ id: "j1", repositoryId: "r1", status: "ready" }], analyses: [{ id: "real_1" }] };

  beforeEach(() => {
    vi.mocked(api.getCurrentUser).mockResolvedValue(user);
    vi.mocked(api.listRepositories).mockResolvedValue({ repositories: [repository] });
    vi.mocked(api.getLatestAnalysis).mockResolvedValue({ analysis: { ...DEMO_REPOS[0].analysis, id: "real_1", projectSummary: "Private summary" } });
    vi.mocked(api.fetchAnalysisFiles).mockResolvedValue({ files: [{ path: "src/secret.ts", size: 1, extension: "ts" }], manifests: [], importGraph: {} });
  });

  it("lists the user's repositories and opens one", async () => {
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "acme/secret" }));
    expect(await screen.findByText("Private summary")).toBeTruthy();
    expect(localStorage.getItem("repodoctor-last-repository")).toBe("r1");
  });

  it("reopens the last repository after a refresh, and hides it on sign-out", async () => {
    localStorage.setItem("repodoctor-last-repository", "r1");
    render(<App />);
    expect(await screen.findByText("Private summary")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText("Sign in to index repositories")).toBeTruthy();
    expect(screen.queryByText("Private summary")).toBeNull();
    expect(screen.queryByText("acme/secret")).toBeNull();
    expect(localStorage.getItem("repodoctor-last-repository")).toBeNull();
  });

  it("drops an impact report that arrives after sign-out", async () => {
    localStorage.setItem("repodoctor-last-repository", "r1");
    let respond!: (value: Awaited<ReturnType<typeof Api.fetchImpact>>) => void;
    vi.mocked(api.fetchImpact).mockReturnValue(new Promise((resolve) => (respond = resolve)));
    render(<App />);
    await screen.findByText("Private summary");
    await userEvent.click(within(document.getElementById("evidence")!).getAllByRole("button")[0]);
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const { buildDemoImpact } = await import("./lib/demos");
    await act(async () => respond({ impact: buildDemoImpact("README.md", "analysis_demo") }));
    expect(screen.queryByRole("complementary", { name: "Impact analysis" })).toBeNull();
    expect(screen.queryByText("Analyzing impact…")).toBeNull();
  });

  it("resumes the progress view when indexing is still running", async () => {
    localStorage.setItem("repodoctor-last-repository", "r1");
    vi.mocked(api.listRepositories).mockResolvedValue({ repositories: [{ ...repository, jobs: [{ id: "j1", repositoryId: "r1", status: "modeling" }], analyses: [] }] });
    render(<App />);
    expect(await screen.findByText("Modeling Dependencies")).toBeTruthy();
  });

  it("keeps a failed job dismissed and the dashboard visible", async () => {
    const failed = { id: "j2", repositoryId: "r1", status: "failed", error: "It broke" };
    vi.mocked(api.startRepositoryIndex).mockResolvedValue({ repository: { id: "r1" }, job: failed });
    vi.mocked(api.getIndexJob).mockResolvedValue({ job: failed });
    render(<App />);
    await screen.findByText("dev@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Analyze" }));
    expect(await screen.findByText("It broke")).toBeTruthy();
    expect(screen.getByText("Interactive Codebase Maps")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    // Longer than the poll interval: the error used to come back.
    await act(() => new Promise((resolve) => setTimeout(resolve, 2800)));
    expect(screen.queryByText("It broke")).toBeNull();
  });

  it("opens impact analysis from an action card, without duplicate-key warnings", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(api.getCurrentUser).mockResolvedValue(null);
    render(<App />);
    await userEvent.click(within(document.querySelector<HTMLElement>(".action-list")!).getByRole("button", { name: /package\.json/ }));
    expect(await screen.findByRole("complementary", { name: "Impact analysis" })).toBeTruthy();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
