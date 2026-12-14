import { createFileRoute } from "@tanstack/react-router";
import { ForgotPasswordForm } from "@/components/forms/ForgotPasswordForm";
import { useRedirectIfAuthed } from "@/lib/authContext";

export const Route = createFileRoute("/forgot-password")({
  component: RouteComponent,
});

function RouteComponent() {
  useRedirectIfAuthed();

  return (
    <div className="flex min-h-[calc(100svh_-_65px)] flex-col justify-center py-6 md:py-10">
      <ForgotPasswordForm />
    </div>
  );
}
