import { ChevronDown } from "lucide-react";

import type { NotificationListView } from "@/lib/useNotificationList";
import { CATEGORY_VIEWS, FILTER_VIEWS } from "@/lib/useNotificationList";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type NotificationViewMenuProps = {
  view: NotificationListView;
  onViewChange: (view: NotificationListView) => void;
};

export function NotificationViewMenu({
  view,
  onViewChange,
}: NotificationViewMenuProps) {
  const viewItem = (option: NotificationListView) => (
    <DropdownMenuItem key={option.label} onSelect={() => onViewChange(option)}>
      {option.label}
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="max-w-full min-w-0 shrink text-left whitespace-normal"
        >
          {view.label}
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        {FILTER_VIEWS.map(viewItem)}
        <DropdownMenuSeparator />
        {CATEGORY_VIEWS.map(viewItem)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
