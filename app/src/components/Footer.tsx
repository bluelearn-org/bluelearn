import {
  FaDiscord,
  FaGithub,
  FaInstagram,
  FaLinkedin,
  FaXTwitter,
  FaYoutube,
} from "react-icons/fa6";

import type { IconType } from "react-icons";

import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useTheme } from "@/lib/themeProvider";

const BLUELEARN_OFFICIAL = import.meta.env.VITE_BLUELEARN_OFFICIAL;

// Link legal pages to marketing site.
const SITE = "https://bluelearn.org";

const LEGAL = [
  { label: "Terms of Service", href: `${SITE}/terms` },
  { label: "Privacy Policy", href: `${SITE}/privacy` },
];

const SOCIALS: Array<{ name: string; href: string; Icon: IconType }> = [
  { name: "GitHub", href: "https://github.com/bluelearn-org", Icon: FaGithub },
  {
    name: "LinkedIn",
    href: "https://www.linkedin.com/company/blue-learn/",
    Icon: FaLinkedin,
  },
  {
    name: "YouTube",
    href: "https://www.youtube.com/@blue-learn",
    Icon: FaYoutube,
  },
  { name: "Discord", href: "https://discord.gg/sZYWpepppF", Icon: FaDiscord },
  { name: "X", href: "https://twitter.com/bluelearnorg", Icon: FaXTwitter },
  {
    name: "Instagram",
    href: "https://instagram.com/Bluelearnorg",
    Icon: FaInstagram,
  },
];

export function Footer() {
  const { theme, setTheme } = useTheme();

  return (
    <footer data-demo-footer className="border-t bg-background">
      <div
        data-demo-footer-inner
        className="mx-auto flex max-w-[1280px] flex-col-reverse items-center gap-4 px-4 py-6 sm:flex-row sm:flex-wrap sm:justify-between sm:px-8 lg:px-16"
      >
        <div
          data-demo-footer-legal
          className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[13px] font-light text-muted-foreground sm:justify-start"
        >
          {BLUELEARN_OFFICIAL == "true" ? (
            <span>&copy; {new Date().getFullYear()} Bluelearn</span>
          ) : (
            <div className="flex gap-1">
              <span>Powered by</span>
              <a
                href="https://bluelearn.org"
                className="underline transition-colors hover:text-foreground"
              >
                Bluelearn
              </a>
            </div>
          )}
          <nav className="flex items-center gap-6">
            {LEGAL.map((link) => (
              <a
                key={link.label}
                href={link.href}
                className="transition-colors hover:text-foreground"
              >
                {link.label}
              </a>
            ))}
          </nav>
        </div>

        <div
          data-demo-footer-tools
          className="flex items-center gap-2 sm:gap-1"
        >
          <div data-demo-footer-theme className="flex items-center space-x-2">
            <Switch
              id="theme-switch"
              checked={theme === "dark"}
              onCheckedChange={(checked) => {
                setTheme(checked ? "dark" : "light");
              }}
            />
            <Label htmlFor="theme-switch">Dark Mode</Label>
          </div>

          {SOCIALS.map(({ name, href, Icon }) => (
            <a
              key={name}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              title={name}
              aria-label={name}
              className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:h-8 sm:w-8"
            >
              <Icon className="h-5 w-5 sm:h-4 sm:w-4" />
            </a>
          ))}
        </div>
      </div>
    </footer>
  );
}
