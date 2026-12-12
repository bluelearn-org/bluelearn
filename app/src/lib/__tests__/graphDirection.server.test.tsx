// @vitest-environment node
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { useGraphDirection } from "@/lib/graphDirection";

function Direction() {
  return <span>{useGraphDirection()}</span>;
}

describe("useGraphDirection on the server", () => {
  it("renders with no window and reads left to right", () => {
    expect(typeof window).toBe("undefined");

    const html = renderToString(<Direction />);

    expect(html).toContain("horizontal");
    expect(html).not.toContain("vertical");
  });
});
