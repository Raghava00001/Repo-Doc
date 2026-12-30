import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ImpactReport } from "@repo-doctor/shared";
import { ImpactPanel } from "./ImpactPanel";

const impact: ImpactReport = {
  targetFile: "src/db.ts",
  directDependents: [
    { path: "src/services/orders.ts", relationship: "imported-by", strength: 90 },
    { path: "test/db.test.ts", relationship: "tested-by", strength: 80 }
  ],
  transitiveFiles: ["src/routes/orders.ts"],
  impactRadius: 2,
  breakageRisk: 32,
  nearbyTests: ["test/db.test.ts"],
  likelyUpdates: ["src/services/orders.ts"],
  explanation: "**db.ts** is directly imported by 1 non-test file.",
  riskBreakdown: [
    { label: "Recent churn", evidence: "changed in 2 of the last 30 commits", points: 14, maxPoints: 35 },
    { label: "Size", evidence: "1.6 KB", points: 8, maxPoints: 25 },
    { label: "Direct dependents", evidence: "1 non-test file imports it", points: 8, maxPoints: 40 },
    { label: "Transitive dependents", evidence: "1 more file reaches it through a chain of imports", points: 2, maxPoints: 20 }
  ],
  graphSource: "imports"
};

describe("ImpactPanel", () => {
  it("closes on Escape, and only on Escape", () => {
    const onClose = vi.fn();
    render(<ImpactPanel impact={impact} onClose={onClose} />);
    fireEvent.keyDown(document.body, { key: "a" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a breakdown whose factors add up to the breakage risk", () => {
    const { container } = render(<ImpactPanel impact={impact} onClose={() => {}} />);
    const text = container.querySelector(".score-breakdown")?.textContent ?? "";
    for (const factor of impact.riskBreakdown!) expect(text).toContain(`${factor.points}/${factor.maxPoints}`);
    expect(text).toContain("32/100");
    expect(impact.riskBreakdown!.reduce((sum, f) => sum + f.points, 0)).toBe(impact.breakageRisk);
  });

  it("lists tests as tested-by, apart from dependents", () => {
    render(<ImpactPanel impact={impact} onClose={() => {}} />);
    expect(screen.getAllByText("Tested by").length).toBeGreaterThan(0);
  });

  it("warns only when the graph is a name-based guess", () => {
    const { container, rerender } = render(<ImpactPanel impact={impact} onClose={() => {}} />);
    expect(container.querySelector(".graph-source-warning")).toBeNull();
    rerender(<ImpactPanel impact={{ ...impact, graphSource: "heuristic" }} onClose={() => {}} />);
    expect(container.querySelector(".graph-source-warning")).not.toBeNull();
  });

  it("never turns a hostile file name in the explanation into HTML", () => {
    const { container } = render(<ImpactPanel impact={{ ...impact, explanation: '**<img src=x onerror="alert(1)">.ts** is imported by 1 file.' }} onClose={() => {}} />);
    expect(container.querySelector("img")).toBeNull();
  });
});
