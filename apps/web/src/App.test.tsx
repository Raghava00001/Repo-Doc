import { render, screen, waitFor, within } from "@testing-library/react";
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
    getLatestAnalysis: vi.fn(),
    fetchAnalysisFiles: vi.fn()
  };
});

const api = await import("./lib/api");
const { App } = await import("./App");

const user: Api.User = { id: "u1", email: "dev@example.com", name: "Dev", role: "member", hasGithubToken: false };

beforeEach(() => {
  vi.mocked(api.getCurrentUser).mockReset().mockResolvedValue(null);
  vi.mocked(api.fetchImpact).mockReset();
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
    const { demoAnalysis } = await import("./lib/mock");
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
