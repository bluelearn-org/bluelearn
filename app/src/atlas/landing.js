import { readPrefs } from "./prefs.js";

const live = import.meta.env.BLUEPRINT_LIVE;
const arrivals = new WeakMap();
let world;

// A release owns one immutable world. Home and Map share even an in-flight read.
export function readWorld() {
  world ??= fetch(`/world/${live ? "live" : "seeded"}.json`)
    .then((response) => {
      if (!response.ok)
        throw new Error(`The map of every guide returned ${response.status}.`);

      return response.json();
    })
    .catch((error) => {
      world = undefined;
      throw error;
    });
  return world;
}

export function prepareLanding({ root, signal, guides, objectives, requests, paths }) {
  readWorld().catch((error) => console.warn("Could not preload the world map", error));

  // Capture before the router clears Home. Key the handoff to this particular
  // document swap, never to a future visit or to the browser history entry.
  document.addEventListener("astro:before-swap", (event) => {
    const next = event.newDocument.querySelector('#content[data-page="map"]');

    if (!next || event.to.searchParams.get("id") !== "world" || event.navigationType === "traverse") return;

    const arrival = { guides, objectives, requests, paths };
    arrivals.set(next, arrival);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || readPrefs().motion === "instant") return;

    const landing = root.querySelector(".landing");
    const planet = landing.querySelector(".planet");
    const art = planet.querySelector("img");
    const adam = art.getBoundingClientRect();
    const rect = landing.getBoundingClientRect();
    const x = adam.left + adam.width / 2;
    const y = adam.top + adam.height / 2;

    if (y < 0 || y > innerHeight) return;

    // Preserve Home's container queries across the swap. Without this parent,
    // phones briefly reflow into the desktop grid before the zoom starts.
    const overlay = document.createElement("div");
    overlay.inert = true;
    Object.assign(overlay.style, {
      container: "workspace / inline-size",
      position: "fixed", top: `${rect.top}px`, left: `${rect.left}px`,
      width: `${rect.width}px`, height: `${rect.height}px`, zIndex: 2,
      pointerEvents: "none",
    });
    // Keep the orbit mask and search field at their original resolution.
    // Only Adam needs to grow; compositing a magnified page drops frames.
    art.style.transform = getComputedStyle(art).transform;
    art.style.animation = "none";
    planet.querySelector(".dots").style.animationPlayState = "paused";
    planet.parentElement.style.overflow = "visible";
    overlay.append(landing);
    next.after(overlay);
    arrival.landing = overlay;
    arrival.enter = (shell) => {
      const target = shell.getBoundingClientRect();
      const dx = target.left + target.width / 2 - x;
      const dy = target.top + target.height / 2 - y;
      const timing = { duration: 320, easing: "cubic-bezier(.32,0,.16,1)" };
      const exit = landing.animate([{ opacity: 1 }, { opacity: 0 }], timing);
      art.animate([
        { transform: art.style.transform },
        { transform: `translate(${dx}px, ${dy}px) scale(2.2)` },
      ], timing);
      exit.onfinish = exit.oncancel = () => {
        overlay.remove();
        delete arrival.landing;
        delete arrival.enter;
      };
      shell.animate([
        { transform: `translate(${-dx}px, ${-dy}px) scale(.2)`, opacity: 0 },
        { transform: "none", opacity: 1 },
      ], { ...timing, duration: 460 });
    };
  }, { capture: true, signal });
}

export function takeLanding(root) {
  const arrival = arrivals.get(root);
  arrivals.delete(root);
  return arrival;
}
