import { Outlet, createFileRoute } from "@tanstack/react-router";
import { SettingsTabs } from "@/components/settings/SettingsTabs";
import { requireSession } from "@/lib/auth";

export const Route = createFileRoute("/settings")({
  ssr: false,
  beforeLoad: requireSession,
  component: RouteComponent,
});

function RouteComponent() {
  return (
    <div
      data-demo-workspace="settings"
      className="min-h-[calc(100svh_-_65px)] bg-background py-8"
    >
      <SettingsTabs />
      <Outlet />
    </div>
  );
}
