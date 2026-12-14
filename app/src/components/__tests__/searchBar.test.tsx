// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchBar } from "@/components/SearchBar";
import { SearchFilterMenu } from "@/components/SearchFilterMenu";

describe("SearchBar", () => {
  afterEach(cleanup);

  it("names the home search field and both icon buttons before typing", () => {
    render(
      <SearchBar
        value=""
        placeholder={"Search any topic\u2026"}
        iconSubmit
        onChange={vi.fn()}
        onSubmit={vi.fn()}
        filter={<SearchFilterMenu value={{}} onChange={vi.fn()} />}
      />
    );

    expect(
      screen.getByRole("textbox", { name: /search any topic/i })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search filters" })).toBeTruthy();
  });

  it("updates the Browse field name when the scope changes with a query present", () => {
    const props = {
      value: "bluelearn",
      onChange: vi.fn(),
      onSubmit: vi.fn(),
      onClear: vi.fn(),
    };
    const { rerender } = render(
      <SearchBar {...props} placeholder="Search the library" />
    );

    expect(
      screen.getByRole("textbox", { name: "Search the library" })
    ).toBeTruthy();

    rerender(<SearchBar {...props} placeholder="Search guides" />);

    expect(screen.getByRole("textbox", { name: "Search guides" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear search" })).toBeTruthy();
  });
});
