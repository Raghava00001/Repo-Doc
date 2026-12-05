import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ArchitectureExplanation } from "@repo-doctor/shared";
import { ArchitecturePanel } from "./ArchitecturePanel";

const architecture: ArchitectureExplanation = {
  summary: "An Express API with a service layer.",
  domains: [],
  dataFlow: [
    { order: 1, label: "Entry", file: "src/server.ts", description: "Starts the server", evidence: "entry point declared in package.json", verified: true },
    { order: 2, label: "Services", file: "src/services/orders.ts", description: "Business logic", evidence: "Guessed from folder names; no import between these steps was confirmed.", verified: false }
  ],
  startHere: ["src/server.ts"],
  avoidFirst: [],
  riskNarrative: "The riskiest file is **src/services/orders.ts** (72/100)."
};

describe("ArchitecturePanel", () => {
  it("renders bold in the risk narrative", () => {
    const { container } = render(<ArchitecturePanel architecture={architecture} />);
    expect(container.querySelector(".arch-risk-narrative strong")?.textContent).toBe("src/services/orders.ts");
  });

  it("never turns a hostile file name in the narrative into HTML", () => {
    // Repository file names are chosen by whoever owns the repository being analysed.
    const hostile = { ...architecture, riskNarrative: 'The riskiest file is **src/<img src=x onerror="alert(1)">.ts** (90/100).' };
    const { container } = render(<ArchitecturePanel architecture={hostile} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".arch-risk-narrative")?.textContent).toContain('<img src=x onerror="alert(1)">');
  });

  it("labels each flow step as verified or guessed", () => {
    render(<ArchitecturePanel architecture={architecture} />);
    expect(screen.getByText(/Verified:/).textContent).toContain("entry point declared in package.json");
    expect(screen.getByText(/Unverified:/).textContent).toContain("Guessed from folder names");
  });

  it("opens a file from the flow", () => {
    const onFileClick = vi.fn();
    render(<ArchitecturePanel architecture={architecture} onFileClick={onFileClick} />);
    fireEvent.click(screen.getByRole("button", { name: "orders.ts" }));
    expect(onFileClick).toHaveBeenCalledWith("src/services/orders.ts");
  });
});
