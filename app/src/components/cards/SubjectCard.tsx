import { Link } from "@tanstack/react-router";
import type { RegisteredRouter, ToPathOption } from "@tanstack/react-router";

import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Footer } from "@/components/cards/Footer";

type SubjectProp = {
  slug: string;
  name: string;
  summary?: string | null;
  status?: string;
  stats?: Array<{ label: string; data: number }>;
  actionBtns?: React.ReactNode;
};

type PropTypes = {
  subject: SubjectProp;
  to: ToPathOption<RegisteredRouter>;
};

export const SubjectCard = ({ subject, to }: PropTypes) => {
  return (
    <Link data-demo-card-link to={to} params={{ slug: subject.slug }}>
      <Card
        data-demo-card="subject"
        className="group flex h-full flex-col justify-between rounded-md bg-background shadow-none transition-colors hover:bg-muted"
      >
        {/* Header */}
        <CardHeader className="p-6">
          <div
            data-demo-card-meta
            className="flex items-center justify-between"
          >
            <p
              data-demo-label
              className="type-label font-mono text-xs tracking-wide text-muted-foreground uppercase"
            >
              Subject
            </p>
            {subject.status && (
              <Badge
                variant="default"
                className="mono-micro rounded-full border border-badge-border bg-badge tracking-[0.08em] text-badge-foreground"
              >
                {subject.status}
              </Badge>
            )}
          </div>

          <h2
            data-demo-card-title
            className="type-subheading line-clamp-2 text-xl font-semibold tracking-tight"
          >
            {subject.name}
          </h2>

          {subject.summary && (
            <p
              data-demo-card-summary
              className="max-w-2xl text-sm text-muted-foreground"
            >
              {subject.summary}
            </p>
          )}
        </CardHeader>

        {/* Footer */}
        {(subject.stats || subject.actionBtns) && (
          <Footer
            data={{ stats: subject.stats, actionBtns: subject.actionBtns }}
          />
        )}
      </Card>
    </Link>
  );
};
