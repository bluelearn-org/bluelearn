// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchBar } from "@/components/SearchBar";
import { SearchFilterMenu } from "@/components/SearchFilterMenu";

function renderSearchBar() {
  render(
    <SearchBar
      value="bluelearn"
      onChange={vi.fn()}
      onSubmit={vi.fn()}
      filter={<SearchFilterMenu value={{}} onChange={vi.fn()} />}
    />
  );
}

describe("SearchBar", () => {
  afterEach(() => {
    cleanup();
  });

  it("gives the input an accessible name", () => {
    renderSearchBar();

    expect(
      screen.getByRole("textbox", { name: "Search guides, objectives..." })
    ).toBeTruthy();
  });

  it("names the clear and filter icon buttons", () => {
    renderSearchBar();

    expect(screen.getByRole("button", { name: "Clear search" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Search filters" })).toBeTruthy();
  });
});
