// Only the browser holds the session cookie. Broadcast changes, never identities.
const changes = new EventTarget();
const channel = new BroadcastChannel("bluelearn:account");
let identity;
let failure;
let checking;
let generation = 0;

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

function publish(user, error = null) {
  // Editing a name does not change the owner of an in-flight save.
  if (!user || user.id !== identity?.id) generation++;
  identity = user;
  failure = error;
  changes.dispatchEvent(new Event("change"));
}

function invalidate() {
  checking = undefined;
  publish(null);
}

export async function publicRequest(
  path,
  { method = "GET", body, signal, userId } = {},
) {
  const headers = { "X-Bluelearn": "1" };
  const file = body instanceof Blob;

  if (userId) headers["X-Bluelearn-User"] = userId;
  if (body !== undefined)
    headers["Content-Type"] = file ? body.type : "application/json";

  let response;
  try {
    response = await fetch(`/account${path}`, {
      method,
      headers,
      signal,
      body: body === undefined || file ? body : JSON.stringify(body),
      mode: "same-origin",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
    });
  } catch (error) {
    if (signal?.aborted) throw error;

    throw problem(
      0,
      "Couldn’t reach Bluelearn. Check your connection and try again.",
    );
  }

  if (response.status === 204) return null;
  if (response.ok)
    return response.headers.get("Content-Type").startsWith("image/")
      ? response.blob()
      : response.json();

  const draft = path === "/drafts" || path.startsWith("/drafts/");
  const messages = {
    400: "Check your entries and try again.",
    401:
      path === "/session"
        ? "Incorrect email or password."
        : "Sign in again to continue.",
    403: "This account cannot perform that action.",
    404: draft ? "This draft is unavailable." : "This item is unavailable.",
    409: draft
      ? "This draft has changed. Reopen it before saving another version."
      : "This item has changed. Reload it and try again.",
    412: "This item has changed. Reload it and try again.",
    413: draft
      ? "This draft is too large to save. Try removing an image."
      : "This is too large to save.",
    422: draft
      ? "Check the draft and its images before saving again."
      : "Check your entries and try again.",
    429: "Too many attempts. Please wait before trying again.",
  };

  throw problem(
    response.status,
    messages[response.status] ||
      "Couldn’t reach the account service. Try again shortly.",
  );
}

// Deduplicate concurrent /me calls. A previous session's late answer must not
// restore its identity after sign-out or replace a newly signed-in account.
function refresh() {
  if (checking) return checking;

  const start = generation;
  checking = publicRequest("/me").then(
    (user) => {
      if (start !== generation) return;

      checking = undefined;

      if (
        user.id !== identity?.id ||
        user.username !== identity.username ||
        user.display_name !== identity.display_name ||
        user.email_confirmed !== identity.email_confirmed ||
        user.roles.length !== identity.roles.length ||
        user.roles.some((role, i) => role !== identity.roles[i])
      )
        publish(user);
    },
    (error) => {
      if (start !== generation) return;

      checking = undefined;

      // Losing the network on focus is not a logout. Keep unsaved edits
      // available for export; the API still authorizes every read and write.
      if (identity && (error.status === 0 || error.status >= 500)) return;
      if (error.status !== 401) publish(null, error);
      else if (identity !== null || failure) publish(null);
    },
  );

  return checking;
}

export async function getAccount() {
  if (identity === undefined || failure) refresh();

  // A concurrent session change can replace the check while we wait.
  while (checking) await checking;

  if (failure) throw failure;

  return identity;
}

export function canReview(user) {
  return user?.roles.some((role) => role === "verifier" || role === "admin") ?? false;
}

export function watchAccount(listener, signal) {
  if (signal?.aborted) return;

  const notify = () => listener(identity, failure);
  changes.addEventListener("change", notify, { signal });

  if (identity === undefined) refresh();
  else notify();
}

export function profileChanged() {
  channel.postMessage("profile");
  refresh();
}

export async function refreshAccount() {
  invalidate();
  channel.postMessage("changed");
  refresh();
  return getAccount();
}

export async function signIn(email, password) {
  await publicRequest("/session", {
    method: "POST",
    body: { email, password },
  });
  const user = await refreshAccount();

  if (!user)
    throw problem(401, "Sign-in didn’t persist. Allow cookies and try again.");

  return user;
}

export async function signOut() {
  await publicRequest("/session", { method: "DELETE", userId: identity?.id });
  invalidate();
  channel.postMessage("changed");
}

export async function accountRequest(path, options) {
  const start = generation;

  if (!options.userId || options.userId !== identity?.id)
    throw problem(401, "Your account changed. Sign in again to continue.");

  try {
    const result = await publicRequest(path, options);

    if (start !== generation) throw problem(401, "Your account changed.");

    return result;
  } catch (error) {
    if (
      start === generation &&
      (error.status === 401 || error.status === 403)
    ) {
      // A rejected role or password is not a logout. Let /me decide
      // whether the session itself changed before notifying every screen.
      await refresh();
    }

    throw error;
  }
}

channel.onmessage = ({ data }) => {
  if (data !== "profile") invalidate();

  refresh();
};
window.addEventListener("focus", refresh);
window.addEventListener("pagehide", (event) => {
  if (event.persisted) invalidate();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) refresh();
});
