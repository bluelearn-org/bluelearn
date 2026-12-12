// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StyleSelector } from "@/components/theme/StyleSelector";

const root = document.documentElement;

function preview() {
  return screen.getByRole("region", { name: "Reading preview" });
}

describe("StyleSelector", () => {
  beforeEach(() => {
    root.dataset.demoBase = "14";
    root.dataset.demoFont = "mona";
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete root.dataset.demoBase;
    delete root.dataset.demoFont;
    localStorage.removeItem("bluelearn-demo-base");
    localStorage.removeItem("bluelearn-demo-font");
  });

  it("shows the returning visitor's typography without a design choice", () => {
    render(<StyleSelector />);

    expect(
      screen.getByRole("radio", { name: "14px", checked: true })
    ).toBeTruthy();
    expect(
      screen.getByRole("radio", { name: "Mona Sans", checked: true })
    ).toBeTruthy();
    expect(preview().textContent).toContain("Mona Sans · 14px");
    expect(
      screen.queryByRole("radio", { name: /^(Original|Alternate demo)$/i })
    ).toBeNull();
  });

  it("updates the reading preview and saves both typography choices", () => {
    render(<StyleSelector />);

    fireEvent.click(screen.getByRole("radio", { name: "16px" }));
    expect(preview().textContent).toContain("Mona Sans · 16px");
    fireEvent.click(screen.getByRole("radio", { name: "Hanken Grotesk" }));

    expect(preview().textContent).toContain("Hanken Grotesk · 16px");
    expect(root.dataset.demoBase).toBe("16");
    expect(root.dataset.demoFont).toBe("hanken");
    expect(localStorage.getItem("bluelearn-demo-base")).toBe("16");
    expect(localStorage.getItem("bluelearn-demo-font")).toBe("hanken");
  });

  it("keeps the preview active when storage refuses a write and clears the warning after a successful write", () => {
    localStorage.setItem("bluelearn-demo-base", "14");
    const storageWrite = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("Storage quota exceeded", "QuotaExceededError");
      });
    render(<StyleSelector />);

    fireEvent.click(screen.getByRole("radio", { name: "16px" }));

    expect(root.dataset.demoBase).toBe("16");
    expect(preview().textContent).toContain("Mona Sans · 16px");
    expect(localStorage.getItem("bluelearn-demo-base")).toBe("14");
    expect(screen.getByRole("status").textContent).toMatch(/could not save/i);

    storageWrite.mockRestore();
    fireEvent.click(screen.getByRole("radio", { name: "18px" }));

    expect(localStorage.getItem("bluelearn-demo-base")).toBe("18");
    expect(screen.queryByRole("status")).toBeNull();
  });
});
