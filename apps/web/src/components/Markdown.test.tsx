import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

describe("Markdown", () => {
  it("renders headings, bold, code, quotes and lists", () => {
    const { container } = render(
      <Markdown text={"### Overview\nStart with **README.md** and `npm run dev`.\n\n> Fix the indexer first\n\n- one\n- two"} />
    );
    expect(container.querySelector("h4")?.textContent).toBe("Overview");
    expect(container.querySelector("strong")?.textContent).toBe("README.md");
    expect(container.querySelector("code")?.textContent).toBe("npm run dev");
    expect(container.querySelector("blockquote")?.textContent).toBe("Fix the indexer first");
    expect([...container.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["one", "two"]);
  });

  it("never turns AI output into live HTML", () => {
    const { container } = render(<Markdown text={'**hi** <img src=x onerror="alert(1)"> <script>alert(2)</script>'} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("<img src=x");
  });
});
