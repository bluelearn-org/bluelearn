import {
  Link,
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { profileActivitySearchSchema } from "@bluelearn/schemas";
import type { ProfileActivitySearch } from "@bluelearn/schemas";
import { useAuth } from "@/lib/authContext";
import { getAvatarUrl, getInitials } from "@/lib/profile";
import { cn } from "@/lib/utils";
import { getProfilePage } from "@/lib/api/identity";
import { ActivityTable } from "@/components/tables/ActivityTable";
import { Separator } from "@/components/ui/separator";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ProfileTabs } from "@/components/ProfileTabs";

export const Route = createFileRoute("/profile/$username")({
  ssr: false,
  validateSearch: profileActivitySearchSchema,
  loader: ({ params, abortController }) =>
    getProfilePage(params.username, { signal: abortController.signal }),
  component: ProfilePage,
  pendingComponent: () => <ProfileMessage>Loading profile...</ProfileMessage>,
  errorComponent: ({ error }) => (
    // TODO: improve error component - add greyscale mascot with "X" eyes
    <ProfileMessage tone="error">{error.message}</ProfileMessage>
  ),
});

function ProfileMessage({
  children,
  tone = "muted",
}: {
  children: React.ReactNode;
  tone?: "muted" | "error";
}) {
  return (
    <p
      className={cn(
        "bg-background py-10 text-sm",
        tone === "error" ? "text-red-600" : "text-muted-foreground"
      )}
    >
      {children}
    </p>
  );
}

function ProfilePage() {
  const { profile, roles, stats, activity, is_owner, followed_subjects } =
    Route.useLoaderData();
  const { session, user } = useAuth();
  const { username } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();

  const setFilters = (next: Partial<ProfileActivitySearch>) =>
    navigate({
      to: "/profile/$username",
      params: { username },
      search: (prev) => ({ ...prev, ...next, page: undefined }),
      replace: true,
    });

  // Hide review stat for non-verifiers.
  const isVerifier = roles.includes("verifier");
  const statsRows = [
    { label: "Upvotes", value: stats.upvotes },
    { label: "Downvotes", value: stats.downvotes },
    { label: "Contributions", value: stats.contributions },
    ...(isVerifier ? [{ label: "Reviews", value: stats.reviews }] : []),
  ];

  const initials = getInitials(profile.display_name || profile.username);

  return (
    <section className="border-b bg-background py-4">
      <ProfileTabs username={profile.username} />
      <div className="mb-item flex flex-col items-center gap-item lg:flex-row lg:justify-between">
        <div className="flex w-full min-w-0 flex-1 items-center gap-4 sm:gap-5">
          <Avatar className="size-20 shrink-0 bg-muted sm:size-28">
            <AvatarImage
              src={getAvatarUrl(profile.id)}
              alt={profile.display_name ?? profile.username}
            />
            <AvatarFallback className="bg-muted text-2xl font-bold">
              {initials}
            </AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <h1 className="wrap-anywhere">
              {profile.display_name ?? profile.username}
            </h1>
            <p className="text-sm wrap-anywhere text-muted-foreground">
              @{profile.username}
            </p>

            {roles.length > 0 && (
              <ul className="mt-2.5 flex flex-wrap items-center gap-2">
                {roles.map((role) => (
                  <li key={role}>
                    <Badge
                      variant="outline"
                      className="mono-micro rounded-full border border-badge-border bg-badge tracking-[0.08em] text-badge-foreground"
                    >
                      {role}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}

            {profile.bio && (
              <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                {profile.bio}
              </p>
            )}
          </div>
        </div>

        <ul className="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap sm:gap-8">
          {statsRows.map((stat) => (
            <li
              key={stat.label}
              className="flex items-center justify-between gap-2 sm:flex-col sm:gap-1"
            >
              <p className="text-sm text-muted-foreground">{stat.label}</p>
              <p className="type-heading tabular-nums">{stat.value}</p>
            </li>
          ))}
        </ul>
      </div>

      <Separator className="mb-8 bg-border" />

      {is_owner && user?.id === profile.id && (
        <section aria-labelledby="followed-subjects-heading" className="mb-8">
          <h2 id="followed-subjects-heading" className="mb-flow">
            Followed Subjects
          </h2>
          {followed_subjects?.length ? (
            <ul className="flex flex-wrap gap-3">
              {followed_subjects.map((subject) => (
                <li key={subject.slug} className="max-w-full min-w-0">
                  <Link
                    to="/subjects/$slug"
                    params={{ slug: subject.slug }}
                    className="text-sm break-words underline underline-offset-4 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    {subject.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              You aren't following any subjects yet.
            </p>
          )}
        </section>
      )}

      <ActivityTable
        key={profile.id}
        canDeleteDrafts={session?.user.id === profile.id}
        onDeleted={() => router.invalidate()}
        activity={activity}
        search={search}
        setFilters={setFilters}
        onPageChange={(next) =>
          navigate({
            to: "/profile/$username",
            params: { username },
            search: (prev) => ({
              ...prev,
              page: next === 1 ? undefined : next,
            }),
            replace: true,
          })
        }
      />
    </section>
  );
}
