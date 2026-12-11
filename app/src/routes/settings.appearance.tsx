import { createFileRoute } from "@tanstack/react-router";

import { ThemeSelector } from "@/components/theme/ThemeSelector";
import { StyleSelector } from "@/components/theme/StyleSelector";

export const Route = createFileRoute("/settings/appearance")({
  component: RouteComponent,
});

function RouteComponent() {
  return (
    <div className="space-y-section">
      <header className="space-y-lead border-b border-border pb-5">
        <h1 className="font-mono text-[14px] tracking-[0.08em] text-muted-foreground uppercase">
          Appearance
        </h1>
      </header>

      <section className="space-y-lead">
        <h2 className="font-mono text-[12px] tracking-[0.08em] text-muted-foreground uppercase">
          Choose Theme
        </h2>

        <ThemeSelector />
      </section>

      <section className="space-y-lead">
        <h2 className="font-mono text-[12px] tracking-[0.08em] text-muted-foreground uppercase">
          Choose Style
        </h2>

        <StyleSelector />
      </section>
    </div>
  );
}
