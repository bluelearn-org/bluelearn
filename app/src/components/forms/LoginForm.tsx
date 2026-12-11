import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import { signIn } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { FieldDescription, FieldGroup, FormField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    setSubmitting(true);

    const { error } = await signIn(email, password);

    setSubmitting(false);

    if (error) {
      if (error.code === "email_not_confirmed") {
        toast.error("Verify your email before signing in.");
        navigate({ to: "/verify-email", search: { email, sent: false } });
        return;
      }
      toast.error(error.message);
      return;
    }
  }

  return (
    <div className={cn("mx-auto w-full max-w-5xl", className)} {...props}>
      <Card className="overflow-hidden rounded-md bg-background shadow-none">
        <form onSubmit={handleSubmit}>
          <CardContent className="grid p-0 md:grid-cols-2">
            {/* Left side - Form */}
            <div className="flex flex-col border-r">
              {/* Header */}
              <CardHeader className="space-y-4 p-6">
                <p className="type-label font-mono text-xs tracking-[0.08em] text-muted-foreground uppercase">
                  Authentication
                </p>

                <div className="space-y-2">
                  <CardTitle className="text-2xl font-semibold tracking-tight">
                    Welcome back
                  </CardTitle>

                  <CardDescription className="text-sm text-muted-foreground">
                    Sign in to start sharing knowledge.
                  </CardDescription>
                </div>
              </CardHeader>

              {/* Form Fields */}
              <div className="flex-1 border-t p-6">
                <FieldGroup className="space-y-5">
                  <FormField label="Email" htmlFor="email" required>
                    <Input
                      id="email"
                      type="email"
                      placeholder="me@example.com"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </FormField>

                  <div className="space-y-lead">
                    <FormField label="Password" htmlFor="password" required>
                      <PasswordInput
                        id="password"
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                    </FormField>

                    <Link
                      to="/forgot-password"
                      className="block w-fit text-xs text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Forgot password?
                    </Link>
                  </div>
                </FieldGroup>
              </div>

              {/* Footer */}
              <CardFooter className="flex flex-col gap-5 border-t p-6">
                <Button
                  type="submit"
                  className="btn-pri w-full"
                  disabled={submitting}
                >
                  {submitting ? "Signing in..." : "Sign in"}
                </Button>

                <FieldDescription className="text-center text-sm">
                  Don't have an account?{" "}
                  <Link
                    to="/register"
                    className="font-medium text-foreground transition-colors hover:underline"
                  >
                    Create one
                  </Link>
                </FieldDescription>
              </CardFooter>
            </div>

            {/* Right side - Image */}
            <div className="relative hidden md:flex md:items-center md:justify-center">
              <img
                src="/assets/adam/adam-arrow-smile.png"
                alt="Login to start contributing"
                className="absolute object-cover p-8"
              />
            </div>
          </CardContent>
        </form>
      </Card>
    </div>
  );
}
