import { createFileRoute } from "@tanstack/react-router";

import { Group } from "@/components/Group";
import { ThemeSelector } from "@/components/theme/ThemeSelector";
import { StyleSelector } from "@/components/theme/StyleSelector";

export const Route = createFileRoute("/settings/appearance")({
  component: RouteComponent,
});

function RouteComponent() {
  return (
    <div className="space-y-group">
      <header>
        <h1 className="font-mono text-[14px] tracking-[0.08em] text-muted-foreground uppercase">
          Appearance
        </h1>
      </header>

      <Group title="Choose Theme">
        <ThemeSelector />
      </Group>

      <Group title="Choose Style">
        <StyleSelector />
      </Group>
    </div>
  );
}
