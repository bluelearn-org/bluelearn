import { Link } from "@tanstack/react-router";
import { Bell, User } from "lucide-react";

import { useAuth } from "@/lib/authContext";

type PropTypes = {
  username: string;
};

const tabClass =
  "flex items-center border-b-2 border-transparent whitespace-nowrap";

export function ProfileTabs({ username }: PropTypes) {
  const { currentProfile } = useAuth();

  if (currentProfile?.username !== username) return null;

  return (
    <nav
      data-demo-workspace-tabs
      aria-label="Profile"
      className="overflow-x-auto border-b"
    >
      <ul className="flex w-max items-center">
        <li>
          <Link
            to="/profile/$username"
            params={{ username }}
            className={tabClass}
          >
            <User aria-hidden="true" className="h-4 w-4" />
            Profile
          </Link>
        </li>
        <li>
          <Link to="/notifications" className={tabClass}>
            <Bell aria-hidden="true" className="h-4 w-4" />
            Notifications
          </Link>
        </li>
      </ul>
    </nav>
  );
}
