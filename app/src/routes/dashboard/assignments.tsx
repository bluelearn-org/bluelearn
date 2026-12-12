import { useState } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import type { AssignmentTable } from "@/lib/api/dashboard";
import { UserRoundArrowLeft } from "@/components/icons/UserRoundArrowLeft";
import { Button } from "@/components/ui/button";
import {
  AssignmentsTable,
  assignmentColumns,
} from "@/components/tables/AssignmentsTable";
import { DashboardPagination } from "@/components/tables/DashboardPagination";
import { ApiError } from "@/lib/api/apiHelpers";
import {
  fetchAssignmentsTable,
  reassignPanelMember,
} from "@/lib/api/dashboard";
import {
  dashboardQuery,
  parseDashboardSearch,
  useDashboardSearch,
  usePageSelection,
} from "@/lib/dashboardFilters";

export const Route = createFileRoute("/dashboard/assignments")({
  validateSearch: parseDashboardSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ deps, abortController }) =>
    fetchAssignmentsTable(dashboardQuery(assignmentColumns, deps), {
      signal: abortController.signal,
    }),
  component: RouteComponent,
});

async function reassignSelectedPanelMembers(
  rows: AssignmentTable,
  selectedIds: ReadonlySet<string>
) {
  const requests: Array<Promise<void>> = [];

  for (const row of rows) {
    if (!row.id || !row.panel_id) continue;
    if (!selectedIds.has(`${row.id}:${row.panel_id}`)) continue;

    requests.push(reassignPanelMember(row.id, row.panel_id));
  }

  const outcomes = await Promise.allSettled(requests);
  let reassigned = 0;
  let conflict: string | undefined;

  for (const outcome of outcomes) {
    if (outcome.status === "fulfilled") {
      reassigned++;
    } else if (
      outcome.reason instanceof ApiError &&
      outcome.reason.status === 409
    ) {
      conflict = outcome.reason.message;
    }
  }

  return { reassigned, conflict };
}

function RouteComponent() {
  const assignments = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const { filters, updateFilters } = useDashboardSearch(search, (next) =>
    navigate({ search: next, replace: true })
  );
  const [selectedIds, setSelectedIds] = usePageSelection(assignments);
  const [isReassigning, setIsReassigning] = useState(false);

  const handleReassign = async () => {
    setIsReassigning(true);

    try {
      const { reassigned, conflict } = await reassignSelectedPanelMembers(
        assignments.data,
        selectedIds
      );

      if (reassigned === 0) {
        toast.error("Could not reassign the selected reviews.", {
          description: conflict,
        });

        return;
      }

      if (reassigned === selectedIds.size) {
        toast.success("Reassigned all selected reviews.");
      } else {
        toast.error(
          `Reassigned ${reassigned} of ${selectedIds.size} selected reviews.`,
          { description: conflict }
        );
      }

      setSelectedIds(new Set());
      await router.invalidate().catch(() => {
        toast.error(
          "Could not refresh assignments. Reload the page to see changes."
        );
      });
    } finally {
      setIsReassigning(false);
    }
  };

  return (
    <div className="space-y-5">
      <header className="flex items-center justify-between gap-3 border-b border-border pb-5 sm:gap-6">
        <div className="space-y-1.5">
          <h1 className="font-mono text-[14px] tracking-[0.08em] text-muted-foreground uppercase">
            Manage Guide Assignments
          </h1>
        </div>

        <div className="flex gap-2">
          <Button
            variant="default"
            className="flex items-center justify-start"
            disabled={selectedIds.size === 0 || isReassigning}
            onClick={handleReassign}
          >
            <UserRoundArrowLeft />
            Reassign
          </Button>
        </div>
      </header>

      <section className="space-y-3">
        <div className="overflow-x-auto">
          {/* AssignmentsTable */}
          <AssignmentsTable
            assignmentsData={assignments.data}
            filters={filters}
            onFiltersChange={updateFilters}
            selectedIds={selectedIds}
            setSelectedIds={setSelectedIds}
          />
        </div>
        <DashboardPagination
          page={search.page ?? 1}
          total={assignments.total}
          onPageChange={(page) =>
            navigate({ search: (prev) => ({ ...prev, page }) })
          }
        />
      </section>
    </div>
  );
}
