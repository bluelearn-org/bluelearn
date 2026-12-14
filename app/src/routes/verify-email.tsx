import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { EmailVerification } from "@/components/forms/EmailVerification";
import { useRedirectIfAuthed } from "@/lib/authContext";

const searchSchema = z.object({
  email: z.string().email().optional().catch(undefined),
  sent: z.boolean().optional().catch(undefined),
});

export const Route = createFileRoute("/verify-email")({
  validateSearch: searchSchema,
  component: RouteComponent,
});

function RouteComponent() {
  useRedirectIfAuthed("/welcome");
  const { email, sent } = Route.useSearch();

  return (
    <div className="flex min-h-[calc(100svh_-_65px)] flex-col justify-center py-6 md:py-10">
      <EmailVerification email={email} justSent={sent} />
    </div>
  );
}
