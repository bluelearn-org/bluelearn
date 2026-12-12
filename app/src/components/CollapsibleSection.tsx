import { ChevronRight } from "lucide-react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

export const CollapsibleSection = ({
  title,
  detail,
  defaultOpen,
  children,
  containerStyles = "border-b py-4",
}: {
  title: React.ReactNode;
  detail?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
  containerStyles?: string;
}) => {
  const Trigger = typeof title === "string" ? "button" : "div";

  return (
    <Collapsible
      defaultOpen={defaultOpen}
      className={`group ${containerStyles}`}
    >
      <CollapsibleTrigger asChild>
        <Trigger className="data-label group/trigger flex w-full cursor-pointer list-none items-center justify-between text-left">
          {typeof title === "string" ? <span>{title}</span> : title}
          {detail != null && (
            <span data-section-detail className="mr-2 ml-auto">
              {detail}
            </span>
          )}
          <ChevronRight className="size-4 shrink-0 transition-transform group-aria-expanded/trigger:rotate-90" />
        </Trigger>
      </CollapsibleTrigger>

      <CollapsibleContent className="mt-4 space-y-2 text-sm">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
};
