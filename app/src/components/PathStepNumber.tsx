export function PathStepNumber({
  children,
  hiddenLabel,
}: {
  children: number;
  hiddenLabel?: boolean;
}) {
  return (
    <span data-path-number aria-hidden={hiddenLabel} className="tabular-nums">
      <svg
        aria-hidden
        viewBox="0 0 32 32"
        className="absolute inset-0 -z-10 size-full"
      >
        <circle cx="16" cy="16" r="15.25" strokeWidth="1.5" />
      </svg>
      {children}
    </span>
  );
}
