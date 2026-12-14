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
  onOpenChange,
  children,
  containerStyles = "border-b py-4",
}: {
  title: React.ReactNode;
  detail?: React.ReactNode;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
  containerStyles?: string;
}) => {
  const Trigger = typeof title === "string" ? "button" : "div";

  return (
    <Collapsible
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange}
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
          <ChevronRight className="size-4 shrink-0 group-aria-expanded/trigger:rotate-90" />
        </Trigger>
      </CollapsibleTrigger>

      <CollapsibleContent className="text-sm">
        <div data-section-body className="space-y-2 pt-4">
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};
