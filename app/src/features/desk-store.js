import { navigate } from "astro:transitions/client";
import { href } from "../../shared.js";
import { writeMaps } from "./desk-maps.js";

// The maps kept in this browser, as one Desk page reads and changes them.
export function deskStore(stored, { dialog, error, clearError }) {
  function save(next) {
    const message = writeMaps(stored, next);

    if (message) {
      error(message);
      return false;
    }

    clearError();

    return true;
  }

  return {
    get maps() {
      return stored.maps;
    },
    save,
    update(next) {
      return save(stored.maps.map((map) => (map.id === next.id ? next : map)));
    },
    open(map, item) {
      dialog.close();
      const url = href("maps", map.id);

      if (item == null) navigate(url);
      else navigate(url, { state: { bpDesk: { map: map.id, trail: [item] } } });
    },
  };
}
