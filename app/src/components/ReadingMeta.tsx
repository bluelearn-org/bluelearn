import { BookOpen, Clock } from "lucide-react";

import {
  MatureContentIcon,
  matureContentColor,
} from "@/components/MatureContentNotice";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatDuration } from "@/lib/guideUtils";
import { cn } from "@/lib/utils";

export type ReaderTag = { id?: string; slug?: string; name: string };

type ReadingMetaProps = {
  createdAt: string;
  guideCount?: number;
  durationMinutes: number;
  mature?: boolean;
  summary: string | null;
  tags: Array<ReaderTag>;
};

export function ReadingMeta({
  createdAt,
  guideCount,
  durationMinutes,
  mature,
  summary,
  tags,
}: ReadingMetaProps) {
  const created = new Date(createdAt);
  const createdLabel = Number.isNaN(created.getTime())
    ? createdAt
    : formatDate(created);

  return (
    <div data-reading-meta className="space-y-lead rounded-lg bg-muted p-flow">
      <div className="flex flex-wrap items-center gap-x-item gap-y-lead text-muted-foreground">
        {createdLabel && (
          <span className="min-w-0 wrap-anywhere">{createdLabel}</span>
        )}
        {guideCount !== undefined && (
          <span className="flex items-center gap-lead whitespace-nowrap">
            <BookOpen aria-hidden="true" size="1em" />
            {guideCount} {guideCount === 1 ? "guide" : "guides"}
          </span>
        )}
        <span className="flex items-center gap-lead whitespace-nowrap">
          <Clock aria-hidden="true" size="1em" />
          {formatDuration(durationMinutes)}
        </span>
        {mature && (
          <span
            className={cn(
              "flex items-center gap-1 font-semibold",
              matureContentColor
            )}
          >
            <MatureContentIcon className="size-5 border-[1.5px] text-[9px]" />
            Mature content
          </span>
        )}
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-lead">
            {tags.map((tag) => (
              <Badge
                key={tag.id ?? tag.slug ?? tag.name}
                variant="outline"
                className="h-auto max-w-full bg-badge wrap-anywhere whitespace-normal text-badge-foreground"
              >
                {tag.name}
              </Badge>
            ))}
          </div>
        )}
      </div>
      {summary && (
        <p className="wrap-anywhere whitespace-pre-line">{summary}</p>
      )}
    </div>
  );
}
