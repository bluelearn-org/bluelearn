import type { Context } from "hono";
import { removeImages } from "./drafts";
import { fields, Refused } from "./http";
import type { HonoEnv, Route } from "./http";
import {
  allowReviewPage,
  auth,
  call,
  dropSession,
  keepSession,
  PASSWORD_GRANT,
} from "./supabase";
import type { Grant } from "./supabase";

type Ctx = Context<HonoEnv>;

const done = (c: Ctx) => c.body(null, 204);

// Longer than Auth needs to send its emails. Raise this if the mail service is
// slower, because a longer answer shows that an email went out.
const SEND_MS = 2_000;

// The answers that show whether an address has an account.
const REGISTERED = ["user_already_exists", "email_exists"];

export function address(value: string) {
  const email = value.trim();

  if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email))
    throw new Refused(422, "invalid input");

  return email;
}

function checkPassword(password: string) {
  // bcrypt only reads the first 72 bytes.
  if (
    [...password].length < 8 ||
    new TextEncoder().encode(password).length > 72 ||
    password.includes("\0")
  )
    throw new Refused(422, "invalid input");
}

const grantFor = (c: Ctx, email: string, password: string) =>
  auth<Grant>(c, PASSWORD_GRANT, { body: { email, password } });

// Other work is already saved when this runs, so a failure here must not
// report that work as failed.
async function endSessions(c: Ctx, token: string, scope: "local" | "global") {
  try {
    await auth(c, `/logout?scope=${scope}`, { token });
  } catch (error) {
    if (!(error instanceof Refused)) throw error;

    c.set("failure", "sign-out");
  }
}

// Asks Auth to email a link. Auth refuses a second email, or one above the
// hourly limit, only when it has something to send. Those refusals, a known
// address and the time it takes would all show who has an account, so every
// accepted request gets the same answer.
async function sendLink(
  c: Ctx,
  path: string,
  options: { method?: string; token?: string; body: object },
) {
  const wait = scheduler.wait(SEND_MS);

  try {
    await auth(c, path, options);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;

    if (error.code === "over_email_send_rate_limit")
      c.set("failure", "email limit");
    else if (!REGISTERED.includes(error.code)) throw error;
  }

  await wait;
  // The answer reports this time in its Server-Timing header.
  c.set("upstream", undefined);
}

async function signIn(c: Ctx) {
  const { email, password } = await fields(c, {
    email: "string",
    password: "string",
  });
  let grant: Grant;

  try {
    grant = await grantFor(c, email.trim(), password);
  } catch (error) {
    if (error instanceof Refused && error.status === 422)
      throw new Refused(401, "invalid email or password");

    throw error;
  }

  const [account] = await call(c, "my_account", null, grant.access_token);

  if (account?.status !== "active") {
    await endSessions(c, grant.access_token, "local");
    throw new Refused(403, "account suspended");
  }

  keepSession(c, grant);
  return done(c);
}

async function signOut(c: Ctx) {
  try {
    if (c.var.token)
      await auth(c, "/logout?scope=local", { token: c.var.token });
  } catch (error) {
    // The session may have ended already. Report anything else, because the
    // session is still open.
    if (!(error instanceof Refused) || error.status !== 401) throw error;
  }

  dropSession(c);
  return done(c);
}

async function me(c: Ctx) {
  const [account] = await call(c, "my_account", null);

  if (!account) throw new Refused(401, "sign in required");
  if (account.status !== "active") throw new Refused(403, "account suspended");

  const { id, username, display_name, roles } = account;
  if (roles.some((role) => role === "verifier" || role === "admin"))
    allowReviewPage(c);

  // Supabase opens no session for an address that is not confirmed.
  return c.json({ id, username, display_name, email_confirmed: true, roles });
}

async function signUp(c: Ctx) {
  const input = await fields(c, {
    email: "string",
    password: "string",
    accepted_policies: "boolean",
  });
  const { password } = input;
  const email = address(input.email);

  checkPassword(password);

  if (!input.accepted_policies) throw new Refused(422, "invalid input");

  await sendLink(c, "/signup", {
    body: { email, password, data: { accepted_policies: true } },
  });
  return done(c);
}

async function resend(c: Ctx) {
  const { email } = await fields(c, { email: "string" });

  await sendLink(c, "/resend", {
    body: { email: address(email), type: "signup" },
  });
  return done(c);
}

async function recover(c: Ctx) {
  const { email } = await fields(c, { email: "string" });

  await sendLink(c, "/recover", { body: { email: address(email) } });
  return done(c);
}

// Reads a link of supabase/templates. The token is in the fragment, which a
// browser never sends to a server.
function readLink(link: string, type: string) {
  const url = link.trim();
  const parts = new URLSearchParams(
    URL.canParse(url) ? new URL(url).hash.slice(1) : "",
  );
  const token = parts.get("token_hash");

  if (!token || parts.get("type") !== type)
    throw new Refused(422, "invalid input");

  return { token, email: parts.get("email") };
}

async function openLink(c: Ctx, link: string, type: string, email: string) {
  const expected = address(email).toLowerCase();
  const { token, email: named } = readLink(link, type);

  // A mistyped address must not use the link up.
  if (named !== expected) throw new Refused(422, "invalid input");

  const grant = await auth<Grant>(c, "/verify", {
    body: { type, token_hash: token },
  });

  // Anyone can edit the address in a link. The token decides whose it is.
  if (grant.user.email !== expected) {
    await endSessions(c, grant.access_token, "local");
    throw new Refused(422, "invalid input");
  }

  return grant.access_token;
}

// The link proves who holds the mailbox. That person sets the username and the
// password, and everyone else is signed out.
async function verify(c: Ctx) {
  const { email, link, password, username } = await fields(c, {
    email: "string",
    link: "string",
    password: "string",
    username: "string",
  });

  checkPassword(password);

  if (!/^[A-Za-z0-9_-]{3,30}$/.test(username))
    throw new Refused(422, "invalid input");
  // Ask before the link is used up, so the person can pick another name.
  if (await call(c, "username_taken", { p_username: username }))
    throw new Refused(409, "conflict");

  const token = await openLink(c, link, "signup", email);
  let saved = true;

  try {
    await call(c, "choose_username", { p_username: username }, token);
  } catch (error) {
    // The link is used up, so the password must still be set, or the person has
    // no way in. The page then says that the name needs another try.
    if (!(error instanceof Refused)) throw error;

    saved = false;
  }

  await setPassword(c, token, { password });
  return saved ? done(c) : c.json({ username_saved: false });
}

async function reset(c: Ctx) {
  const { email, link, password } = await fields(c, {
    email: "string",
    link: "string",
    password: "string",
  });

  checkPassword(password);
  await setPassword(c, await openLink(c, link, "recovery", email), {
    password,
  });
  return done(c);
}

// Changes the password and signs out every device. A refused change only ends
// the session that was opened to make it.
async function setPassword(
  c: Ctx,
  token: string,
  body: { password: string; current_password?: string },
) {
  try {
    await auth(c, "/user", { method: "PUT", token, body });
  } catch (error) {
    // Someone who came by a link has used it up. If the password was already
    // the right one, there is nothing left to change.
    const unchanged =
      body.current_password === undefined &&
      error instanceof Refused &&
      error.status === 409;

    if (!unchanged) {
      await endSessions(c, token, "local");
      throw error;
    }
  }

  await endSessions(c, token, "global");
}

const currentUser = (c: Ctx) =>
  auth<Grant["user"]>(c, "/user", { method: "GET", token: c.var.token });

async function security(c: Ctx) {
  const { email } = await currentUser(c);

  return c.json({ email });
}

// Opens a second session, which proves that the password was just entered.
async function reauthenticate(c: Ctx, password: string) {
  const { email = "" } = await currentUser(c);
  const grant = await grantFor(c, email, password);

  return { email, token: grant.access_token };
}

async function changeEmail(c: Ctx) {
  const input = await fields(c, { current_password: "string", email: "string" });
  const next = address(input.email);
  const { email, token } = await reauthenticate(c, input.current_password);

  try {
    if (next.toLowerCase() === email.toLowerCase())
      throw new Refused(422, "invalid input");

    await sendLink(c, "/user", { method: "PUT", token, body: { email: next } });
  } finally {
    await endSessions(c, token, "local");
  }

  return done(c);
}

// The link can open on a device where nobody, or someone else, is signed in.
async function confirmEmail(c: Ctx) {
  const { link } = await fields(c, { link: "string" });
  const { token } = readLink(link, "email_change");
  const grant = await auth<Partial<Grant>>(c, "/verify", {
    body: { type: "email_change", token_hash: token },
  });

  // Each address gets a link. The first one opens no session.
  if (!grant.access_token) return c.json({ confirmed: false });

  // The database has ended the older sessions. This ends the new one.
  await endSessions(c, grant.access_token, "global");

  if (grant.user?.id === c.var.reader) dropSession(c);

  return c.json({ confirmed: true });
}

async function changePassword(c: Ctx) {
  const { current_password, password } = await fields(c, {
    current_password: "string",
    password: "string",
  });

  checkPassword(password);

  const { token } = await reauthenticate(c, current_password);

  await setPassword(c, token, { password, current_password });
  dropSession(c);
  return done(c);
}

async function deleteAccount(c: Ctx) {
  const { current_password, confirmation } = await fields(c, {
    current_password: "string",
    confirmation: "string",
  });

  if (confirmation !== "DELETE") throw new Refused(422, "invalid input");

  const { token } = await reauthenticate(c, current_password);
  // The first step below ends the session that this page came with.
  c.set("token", token);

  try {
    // An upload that had already started can still finish after that step, so
    // look again a moment later.
    for (const pause of [0, 1_000]) {
      await scheduler.wait(pause);

      const images = await call(c, "prepare_deletion", null);

      // Storage takes 1,000 names in one request.
      for (let i = 0; i < images.length; i += 1000)
        await removeImages(c, images.slice(i, i + 1000));
    }

    // Refuses while a private image is left, so the person can try again.
    await call(c, "delete_account", null);
  } catch (error) {
    await endSessions(c, token, "local");
    throw error;
  }

  dropSession(c);
  return done(c);
}

export const identity: Route[] = [
  { method: "POST", path: "/session", who: "anyone", run: signIn },
  { method: "DELETE", path: "/session", who: "anyone", run: signOut },
  { method: "GET", path: "/me", who: "session", run: me },
  { method: "POST", path: "/identity/signup", who: "anyone", run: signUp },
  { method: "POST", path: "/identity/resend", who: "anyone", run: resend },
  {
    method: "POST",
    path: "/identity/verify",
    who: "anyone",
    run: verify,
  },
  { method: "POST", path: "/identity/recover", who: "anyone", run: recover },
  {
    method: "POST",
    path: "/identity/reset",
    who: "anyone",
    run: reset,
  },
  { method: "GET", path: "/identity/security", run: security },
  { method: "POST", path: "/identity/email", run: changeEmail },
  {
    method: "POST",
    path: "/identity/confirm-email",
    who: "anyone",
    run: confirmEmail,
  },
  { method: "POST", path: "/identity/password", run: changePassword },
  { method: "POST", path: "/identity/delete", run: deleteAccount },
];
