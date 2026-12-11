import { useId } from "react";
import type { ReactNode } from "react";

type GroupProps = {
  title: ReactNode;
  description?: ReactNode;
  headingLevel?: 2 | 3 | 4;
  children: ReactNode;
  className?: string;
};

export function Group({
  title,
  description,
  headingLevel = 2,
  children,
  className,
}: GroupProps) {
  const headingId = useId();
  const Heading = `h${headingLevel}` as const;

  return (
    <section aria-labelledby={headingId} className={className}>
      <div className="mb-lead space-y-1">
        <Heading
          id={headingId}
          className="font-mono text-[12px] tracking-[0.08em] text-muted-foreground uppercase"
        >
          {title}
        </Heading>
        {description && (
          <p className="text-xs text-muted-foreground">{description}</p>
        )}
      </div>

      <div className="space-y-flow">{children}</div>
    </section>
  );
}
