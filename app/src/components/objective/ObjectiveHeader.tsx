import type { Objective } from "@bluelearn/schemas";
import type { ReactNode } from "react";
import { ReadingToolbar } from "@/components/ReadingToolbar";
import { ReadingMeta } from "@/components/ReadingMeta";

type PropTypes = {
  objective: Pick<
    Objective,
    "title" | "summary" | "curator" | "curator_id" | "created_at" | "tags"
  >;
  children: ReactNode;
  stats: {
    guides: number;
    durationMinutes: number;
  };
};

export const ObjectiveHeader = ({ objective, stats, children }: PropTypes) => {
  return (
    <header className="reading-header">
      <h1 className="wrap-anywhere">
        {objective.title ?? "Untitled objective"}
      </h1>

      <ReadingToolbar
        username={objective.curator}
        userId={objective.curator_id}
      >
        {children}
      </ReadingToolbar>
      <ReadingMeta
        createdAt={objective.created_at}
        guideCount={stats.guides}
        durationMinutes={stats.durationMinutes}
        summary={objective.summary}
        tags={objective.tags}
      />
    </header>
  );
};
