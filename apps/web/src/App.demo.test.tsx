import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as Api from "./lib/api";

// The hosted demo (GitHub Pages) is built with DEMO_ONLY and has no API behind it.
vi.mock("./lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  DEMO_ONLY: true,
  startRepositoryIndex: vi.fn()
}));

const api = await import("./lib/api");
const { App } = await import("./App");

const scrollIntoView = vi.fn();

beforeEach(() => {
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
  localStorage.setItem("repodoctor-seen-tour", "true");
});

async function analyze(url: string) {
  const input = screen.getByRole("textbox", { name: "GitHub repository URL" });
  await userEvent.clear(input);
  await userEvent.type(input, url);
  await userEvent.click(screen.getByRole("button", { name: "Analyze" }));
}

describe("App in the hosted demo", () => {
  it("analyzes a sample repository from its URL without calling the API", async () => {
    render(<App />);
    await analyze("https://github.com/ledger-org/Actix-Ledger.git/");
    expect(screen.getByText(/Loaded demo repository: Actix Ledger/)).toBeTruthy();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(api.startRepositoryIndex).not.toHaveBeenCalled();
  });

  it("explains why another repository cannot be analyzed and keeps the report visible", async () => {
    render(<App />);
    await analyze("https://github.com/expressjs/express");
    expect(screen.getByText(/only includes the three sample repositories/)).toBeTruthy();
    expect(screen.getByText("Interactive Codebase Maps")).toBeTruthy();
    expect(api.startRepositoryIndex).not.toHaveBeenCalled();
  });

  it("scrolls to the architecture report when its tab is selected", async () => {
    render(<App />);
    await userEvent.click(screen.getByRole("link", { name: "Architecture" }));
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect((scrollIntoView.mock.instances[0] as unknown as Element).id).toBe("architecture");
  });
});
