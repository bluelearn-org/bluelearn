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
      className="mx-auto min-h-[calc(100svh_-_65px)] max-w-[1280px] bg-background px-4 py-8 sm:px-8 lg:px-16"
    >
      <SettingsTabs />
      <Outlet />
    </div>
  );
}
