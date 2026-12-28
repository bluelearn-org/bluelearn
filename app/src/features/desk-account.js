import { href } from "../../shared.js";
import { watchAccount } from "../data/account.js";

export const accountAddress = (id) => href("maps", "", { account: id });
const errors = {
  400: "Check the map and try again.",
  404: "This map is unavailable. Check your account or go back to My maps.",
  409: "This map changed elsewhere. Reopen it before editing or removing it.",
  413: "This map is too large to save. Reduce it to less than 2 MB.",
  422: "Check the map name and links. Unlink any unavailable drafts before saving.",
};
export const accountMessage = (error) => errors[error.status] || error.message;

// Discard the previous account's DOM and cancel its requests on identity change.
export function watchOwner(signal, render) {
  let session;
  let owner;

  watchAccount((user, error) => {
    if (user && user.id === owner) return;

    session?.abort();
    owner = user?.id;
    session = new AbortController();
    render(user, error, AbortSignal.any([signal, session.signal]));
  }, signal);
}
