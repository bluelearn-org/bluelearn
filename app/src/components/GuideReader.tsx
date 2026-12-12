import { ShieldCheck } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import type { Guide } from "@bluelearn/schemas";
import type { GuideType } from "@/types/guides";
import type { GuideBlockProps } from "@/components/blue_markdown/BlueMarkdown";
import type { ReaderTag } from "@/components/ReadingMeta";
import { ReadingToolbar } from "@/components/ReadingToolbar";
import { Badge } from "@/components/ui/badge";
import { DisclaimerBanner } from "@/components/DisclaimerBanner";
import { GuideToc } from "@/components/GuideToc";
import { BlueMarkdown } from "@/components/blue_markdown/BlueMarkdown";
import { ReadingMeta } from "@/components/ReadingMeta";

export type ReaderGuide = Omit<
  Guide,
  "tags" | "variant_id" | "is_official" | "knowledge_type" | "author_id"
> & {
  author_id?: string | null;
  tags: Array<ReaderTag>;
};

type PropTypes = {
  guide: ReaderGuide;
  guideType?: GuideType;
  showToc?: boolean;
  isOfficial?: boolean;
  BlockWrapper?: ComponentType<GuideBlockProps>;
  contentNotice?: ReactNode;
  sidebar?: ReactNode;
  children?: ReactNode;
};

export const GuideReader = ({
  guide,
  guideType,
  showToc = false,
  isOfficial = false,
  BlockWrapper,
  contentNotice,
  sidebar,
  children,
}: PropTypes) => {
  const content = contentNotice ?? (
    <BlueMarkdown body={guide.body ?? ""} BlockWrapper={BlockWrapper} />
  );

  return (
    <>
      {guide.disclaimers.length > 0 && (
        <DisclaimerBanner disclaimers={guide.disclaimers} />
      )}

      <header className="reading-header">
        <div className="flex flex-wrap items-start justify-between gap-lead">
          <div className="flex min-w-0 items-start gap-lead">
            {showToc && !contentNotice && <GuideToc body={guide.body ?? ""} />}
            <h1 className="min-w-0 wrap-anywhere">{guide.title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-lead empty:hidden">
            {isOfficial && (
              <Badge
                variant="outline"
                className="h-auto border-badge-border bg-transparent text-primary [&>svg]:size-[1em]!"
              >
                <ShieldCheck
                  aria-hidden="true"
                  className="fill-primary text-background"
                  strokeWidth={2.5}
                />
                Official
              </Badge>
            )}
            {guideType && (
              <Badge
                variant="outline"
                className="h-auto bg-badge text-badge-foreground"
              >
                {guideType}
              </Badge>
            )}
          </div>
        </div>

        <ReadingToolbar username={guide.author} userId={guide.author_id}>
          {children}
        </ReadingToolbar>
        <ReadingMeta
          createdAt={guide.created_at}
          durationMinutes={guide.duration_minutes}
          mature={guide.disclaimers.includes("mature")}
          summary={guide.summary}
          tags={guide.tags}
        />
      </header>

      {sidebar ? (
        <div data-demo="reader-page" className="flex flex-col md:grid">
          {sidebar}
          <div className="min-w-0">{content}</div>
        </div>
      ) : (
        content
      )}
    </>
  );
};
