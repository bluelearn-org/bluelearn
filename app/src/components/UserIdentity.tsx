import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getAvatarUrl, getInitials } from "@/lib/profile";

type UserIdentityProps = {
  id?: string | null;
  username: string;
  name?: string | null;
};

export function UserIdentity({ id, username, name }: UserIdentityProps) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Avatar size="lg" aria-hidden="true">
        {id && <AvatarImage src={getAvatarUrl(id)} alt="" />}
        <AvatarFallback className="bg-primary/10 font-semibold text-primary">
          {getInitials(name || username)}
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 wrap-anywhere">
        <span className="block font-semibold">{name || `@${username}`}</span>
        {name && (
          <span className="block text-sm text-muted-foreground">
            @{username}
          </span>
        )}
      </span>
    </span>
  );
}
