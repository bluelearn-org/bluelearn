import { createFileRoute } from "@tanstack/react-router";
import { ResetPasswordForm } from "@/components/forms/ResetPasswordForm";

export const Route = createFileRoute("/reset-password")({
  component: RouteComponent,
});

function RouteComponent() {
  return (
    <div className="flex min-h-[calc(100svh_-_65px)] flex-col justify-center py-6 md:py-10">
      <ResetPasswordForm />
    </div>
  );
}
