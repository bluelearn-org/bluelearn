// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Pagination } from "@/components/Pagination";

function renderPagination(onPageSelect = vi.fn()) {
  render(
    <Pagination
      activePageNo={2}
      totalPages={5}
      onPageSelect={onPageSelect}
      toFirst={vi.fn()}
      onPrevious={vi.fn()}
      onNext={vi.fn()}
      toLast={vi.fn()}
    />
  );
}

describe("Pagination", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders every control as a focusable button", () => {
    renderPagination();

    const controls = screen.getAllByRole("button");
    expect(controls.length).toBeGreaterThanOrEqual(5);
    for (const control of controls) {
      expect(control.tabIndex).toBe(0);
    }
  });

  it("marks the current page and selects another on click", () => {
    const onPageSelect = vi.fn();
    renderPagination(onPageSelect);

    expect(
      screen.getByRole("button", { name: "2" }).getAttribute("aria-current")
    ).toBe("page");

    fireEvent.click(screen.getByRole("button", { name: "3" }));
    expect(onPageSelect).toHaveBeenCalledWith(3);
  });
});
