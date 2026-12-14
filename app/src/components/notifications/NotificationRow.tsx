import type { Notification } from "@bluelearn/schemas";

import type { NotificationView } from "@/lib/notifications";
import { getAvatarUrl } from "@/lib/profile";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

type NotificationRowProps = {
  notification: Notification;
  view: NotificationView;
  onOpen: () => void;
  // The bell panel shows the view's hint; the notifications page does not.
  showHint?: boolean;
};

export function NotificationRow({
  notification,
  view,
  onOpen,
  showHint = false,
}: NotificationRowProps) {
  const { actor, occurred_at, read_at } = notification;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 px-3 py-3 text-left text-base hover:bg-muted/50 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-4"
    >
      <Avatar className="h-9 w-9 shrink-0">
        {actor && (
          <AvatarImage
            src={getAvatarUrl(actor.id)}
            alt={`@${actor.username}`}
          />
        )}
        <AvatarFallback>
          <view.icon className="h-4 w-4 text-muted-foreground" />
        </AvatarFallback>
      </Avatar>

      <span className="wrap-anywhere">
        <span className="type-subheading block">{view.title}</span>
        <span className="mt-0.5 line-clamp-3 text-muted-foreground">
          {view.body}
        </span>
        {showHint && view.hint && (
          <span className="block text-sm text-muted-foreground">
            {view.hint}
          </span>
        )}
      </span>

      <span className="col-start-2 flex items-center gap-2 sm:col-start-3">
        <time dateTime={occurred_at} className="text-xs text-muted-foreground">
          {dateFormat.format(new Date(occurred_at))}
        </time>
        <span
          aria-hidden
          className={cn(
            "h-2 w-2 rounded-full",
            read_at ? "bg-transparent" : "bg-brand-burnt-orange"
          )}
        />
        {!read_at && <span className="sr-only">Unread</span>}
      </span>
    </button>
  );
}
