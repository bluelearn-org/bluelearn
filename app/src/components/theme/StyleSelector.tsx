import { useEffect, useState } from "react";

const styles = [
  { id: "original", name: "Original" },
  { id: "alternate", name: "Alternate demo" },
] as const;
type Style = (typeof styles)[number]["id"];
const bases = ["14", "16", "18"] as const;
type Base = (typeof bases)[number];

export function StyleSelector() {
  const [style, setStyle] = useState<Style>("original");
  const [base, setBase] = useState<Base>("18");
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    setStyle(
      document.documentElement.dataset.style === "alternate"
        ? "alternate"
        : "original"
    );
    const savedBase = document.documentElement.dataset.demoBase;
    setBase(savedBase === "14" || savedBase === "16" ? savedBase : "18");
  }, []);

  function selectStyle(next: Style) {
    document.documentElement.dataset.style = next;
    setStyle(next);
    try {
      localStorage.setItem("bluelearn-style", next);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  function selectBase(next: Base) {
    document.documentElement.dataset.demoBase = next;
    setBase(next);
    try {
      localStorage.setItem("bluelearn-demo-base", next);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }

  return (
    <fieldset data-demo-design-selector>
      <legend className="mb-1 text-sm font-medium">Design version</legend>
      <p className="text-sm text-muted-foreground">
        Compare Original with the Alternate demo: adjustable type, editorial
        layouts, flat surfaces, and shared controls.
      </p>
      <div className="mt-lead flex flex-wrap gap-4">
        {styles.map((option) => (
          <label
            key={option.id}
            className="flex cursor-pointer items-center gap-2"
          >
            <input
              type="radio"
              name="design-version"
              value={option.id}
              checked={style === option.id}
              onChange={() => selectStyle(option.id)}
            />
            {option.name}
          </label>
        ))}
      </div>
      {style === "alternate" && (
        <fieldset className="mt-item">
          <legend className="mb-1 text-sm font-medium">
            Alternate demo base
          </legend>
          <p className="text-sm text-muted-foreground">
            Type and spacing follow this base. Touch targets keep their minimum
            size.
          </p>
          <div className="mt-lead flex flex-wrap gap-4">
            {bases.map((size) => (
              <label
                key={size}
                className="flex cursor-pointer items-center gap-2"
              >
                <input
                  type="radio"
                  name="demo-base"
                  value={size}
                  checked={base === size}
                  onChange={() => selectBase(size)}
                />
                {size}px
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {storageError && (
        <p role="status" className="mt-lead">
          This choice applies now. Your browser could not save it for next time.
        </p>
      )}
    </fieldset>
  );
}
