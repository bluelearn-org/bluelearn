import { useEffect, useState } from "react";

import { cn } from "@/lib/utils";

const styles = [
  { id: "original", name: "Original" },
  { id: "alternate", name: "Alternate demo" },
] as const;
type Style = (typeof styles)[number]["id"];
const bases = ["14", "16", "18"] as const;
type Base = (typeof bases)[number];
const faces = [
  {
    id: "instrument",
    name: "Instrument Sans",
    className: '[font-family:"Instrument_Sans_Variable",sans-serif]',
  },
  {
    id: "mona",
    name: "Mona Sans",
    className: '[font-family:"Mona_Sans_Variable",sans-serif]',
  },
  {
    id: "schibsted",
    name: "Schibsted Grotesk",
    className: '[font-family:"Schibsted_Grotesk_Variable",sans-serif]',
  },
  {
    id: "hanken",
    name: "Hanken Grotesk",
    className: '[font-family:"Hanken_Grotesk_Variable",sans-serif]',
  },
] as const;
type Face = (typeof faces)[number]["id"];

function isFace(value: string | undefined): value is Face {
  return faces.some((face) => face.id === value);
}

export function StyleSelector() {
  const [style, setStyle] = useState<Style>("original");
  const [base, setBase] = useState<Base>("18");
  const [face, setFace] = useState<Face>("instrument");
  const [storageError, setStorageError] = useState(false);

  useEffect(() => {
    setStyle(
      document.documentElement.dataset.style === "alternate"
        ? "alternate"
        : "original"
    );
    const savedBase = document.documentElement.dataset.demoBase;
    setBase(savedBase === "14" || savedBase === "16" ? savedBase : "18");
    const savedFace = document.documentElement.dataset.demoFont;
    setFace(isFace(savedFace) ? savedFace : "instrument");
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

  function selectFace(next: Face) {
    document.documentElement.dataset.demoFont = next;
    setFace(next);
    try {
      localStorage.setItem("bluelearn-demo-font", next);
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
      {style === "alternate" && (
        <fieldset className="mt-item">
          <legend className="mb-1 text-sm font-medium">Typeface</legend>
          <p className="text-sm text-muted-foreground">
            Headings and body text use this face. Code stays in JetBrains Mono.
          </p>
          <div className="mt-lead flex flex-wrap gap-4">
            {faces.map((option) => (
              <label
                key={option.id}
                className={cn(
                  "flex cursor-pointer items-center gap-2",
                  option.className
                )}
              >
                <input
                  type="radio"
                  name="demo-font"
                  value={option.id}
                  checked={face === option.id}
                  onChange={() => selectFace(option.id)}
                />
                {option.name}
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
