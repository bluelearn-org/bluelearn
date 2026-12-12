// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useGraphDirection } from "@/lib/graphDirection";

// jsdom has no matchMedia. This one answers min-width and max-width queries
// for a settable viewport width and tells listeners when the answer flips.
function stubViewport(initialWidth: number) {
  let width = initialWidth;
  const queries: Array<{
    matches: () => boolean;
    listeners: Set<() => void>;
  }> = [];

  window.matchMedia = (query: string) => {
    const [, kind, px] = /\((min|max)-width:\s*(\d+)px\)/.exec(query)!;
    const matches = () =>
      kind === "min" ? width >= Number(px) : width <= Number(px);
    const entry = { matches, listeners: new Set<() => void>() };
    queries.push(entry);
    return {
      get matches() {
        return matches();
      },
      addEventListener: (_: string, listener: () => void) =>
        entry.listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        entry.listeners.delete(listener),
    } as unknown as MediaQueryList;
  };

  return (next: number) => {
    const before = queries.map((q) => q.matches());
    width = next;
    queries.forEach((q, i) => {
      if (q.matches() !== before[i]) q.listeners.forEach((l) => l());
    });
  };
}

const originalMatchMedia = window.matchMedia;

describe("useGraphDirection", () => {
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it.each([
    [390, "vertical"],
    [767, "vertical"],
    [768, "horizontal"],
    [1440, "horizontal"],
  ])("reads a %ipx wide screen as %s", (width, direction) => {
    stubViewport(width);

    const { result } = renderHook(() => useGraphDirection());

    expect(result.current).toBe(direction);
  });

  it("turns the graph when the screen crosses the breakpoint, both ways", () => {
    const resize = stubViewport(1024);
    const { result } = renderHook(() => useGraphDirection());
    expect(result.current).toBe("horizontal");

    act(() => resize(500));
    expect(result.current).toBe("vertical");

    act(() => resize(900));
    expect(result.current).toBe("horizontal");
  });
});
