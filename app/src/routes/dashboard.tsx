import { Outlet, createFileRoute } from "@tanstack/react-router";
import {
  DashboardSidebar,
  DashboardTabs,
} from "@/components/sidebar/DashboardSidebar";
import { requireSession } from "@/lib/auth";

export const Route = createFileRoute("/dashboard")({
  ssr: false,
  beforeLoad: requireSession,
  component: RouteComponent,
});

function RouteComponent() {
  return (
    <div
      data-demo-workspace="dashboard"
      className="flex min-h-[calc(100svh_-_65px)] bg-background"
    >
      <DashboardSidebar />
      <div
        data-demo-workspace-content
        className="min-w-0 flex-1 py-8 md:border-l"
      >
        <DashboardTabs />
        <Outlet />
      </div>
    </div>
  );
}
