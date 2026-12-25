export function guardEdits(signal, canLeave) {
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (!canLeave()) event.preventDefault();
    },
    { signal },
  );

  // Cancelling Astro preparation delegates to the browser and beforeunload.
  document.addEventListener(
    "astro:before-preparation",
    (event) => {
      if (event.navigationType === "traverse") return;

      const load = event.loader;
      event.loader = async () => {
        await load();

        if (!signal.aborted && !canLeave()) event.preventDefault();
      };
    },
    { signal },
  );

  // Ask before the address changes. By `popstate`, the shell has already
  // aborted this page and removed its listeners.
  if ("navigation" in window) {
    window.navigation.addEventListener(
      "navigate",
      (event) => {
        if (
          event.navigationType !== "traverse" ||
          !event.destination.sameDocument ||
          !event.cancelable ||
          canLeave()
        )
          return;

        if (!window.confirm("Leave and lose your unsaved changes?"))
          event.preventDefault();
      },
      { signal },
    );

    return;
  }

  // Without that event, Back changes the address first. Restore its history
  // entry if the editor stays, without remounting it.
  const index = history.state?.index;
  let restoring = false;
  window.addEventListener(
    "popstate",
    (event) => {
      const next = event.state?.index;

      if (restoring && next === index) {
        restoring = false;
        event.stopImmediatePropagation();
        return;
      }
      if (next == null || index == null || next === index || canLeave()) return;
      if (window.confirm("Leave and lose your unsaved changes?")) return;

      event.stopImmediatePropagation();
      restoring = true;
      history.go(index - next);
    },
    { capture: true, signal },
  );
}
