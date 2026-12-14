import { createFileRoute } from "@tanstack/react-router";
import { RegisterForm } from "@/components/forms/RegisterForm";
import { useRedirectIfAuthed } from "@/lib/authContext";
import { buildPageMeta } from "@/lib/seo";

export const Route = createFileRoute("/register")({
  head: () => ({
    meta: buildPageMeta(
      "Register",
      "Create a free Bluelearn account to learn, write guides, and help make knowledge accessible to everyone."
    ),
  }),
  component: RouteComponent,
});

function RouteComponent() {
  useRedirectIfAuthed("/welcome");

  return (
    <div className="flex min-h-[calc(100svh_-_65px)] flex-col justify-center py-6 md:py-10">
      <RegisterForm />
    </div>
  );
}
