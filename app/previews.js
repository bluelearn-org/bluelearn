import { marked } from "marked";
import { esc } from "./shared.js";
import { illustration } from "./studies.js";

export function portrait(name) {
  const words = name.match(/[\p{L}\p{N}]+/gu) || [name];
  const initials =
    words.length > 1
      ? Array.from(words[0])[0] + Array.from(words[1])[0]
      : Array.from(words[0]).slice(0, 2).join("");

  return `<span class="bp-portrait" aria-hidden="true" data-portrait="${esc(name)}">${esc(initials)}</span>`;
}

// Small subject plates for text-only guides. The guide title and credit live outside the artwork.
const plates = [
  [
    /contribut.*guide|writing|essay|draft/,
    64,
    `<path d="M45 17h59v74H45zM56 32h35M56 45h24M56 58h18M56 77h14"/><path class="bp-ink" fill="var(--bp-wash)" d="m80 75 4-16 34-34q6-6 12 0t0 12L96 71Zm4-16 12 12m16-40 12 12M80 75l9-10"/>`,
  ],
  [
    /contribut|collaborat|discussion|dialogue|communication/,
    162,
    `<path d="M23 22h78v43H54L37 80V65H23zM38 38h48M38 49h34"/><path class="bp-ink" fill="var(--bp-wash)" d="M75 49h62v34h-10v13l-15-13H75z"/><path d="M94 66h1m10 0h1m10 0h1" stroke-width="4"/>`,
  ],
  [
    /subject|collection|categor|classif/,
    292,
    `<path d="M27 36V18h39l9 9h57v57M37 48V35h85v12M21 47h118l-9 43H30Z"/><path class="bp-ink" d="M65 60h30v12H65zM73 66h14"/>`,
  ],
  [
    /bluelearn|introduction to learning/,
    235,
    `<path d="m49 46 84-30-32 76-21-29-16 15 3-24Zm18 8 66-38-53 47m-16 15 10-19"/><path d="M15 80q17 12 26-2t-6-9 17 21" stroke-dasharray="3 5"/><path class="bp-ink" d="M39 18v16m-8-8h16m77 40v12m-6-6h12"/>`,
  ],
  [
    /belief|emotion|bias|mind|philosoph|psycholog/,
    327,
    `<path d="M20 54Q80-6 140 54 80 114 20 54Z"/><circle cx="80" cy="54" r="23"/><circle cx="80" cy="54" r="10" fill="currentColor"/><path class="bp-ink" d="M80 11v10M45 20l5 9m65-9-5 9M45 88l5-9m65 9-5-9M80 87v10"/>`,
  ],
  [
    /agricultur|plant|herb|garden|compost|dendrolog|food|leaf/,
    154,
    `<path d="M19 82h122M38 91h84M80 82V44M80 66C49 66 41 51 38 29C65 28 80 39 80 66ZM80 49C79 27 96 15 123 17C119 40 105 51 80 49Z"/>
    <path class="bp-ink" d="m53 43 27 23m26-37L80 49M56 82l13-8h21l14 8"/><path d="m80 82-8 11m8-11 8 11"/>`,
  ],
  [
    /complexity|algorithm|search|logic|tree|network|machine learning|artificial intelligence|recursi/,
    264,
    `<path d="M80 26v11H42v11m38-11h38v11M42 60v9H23v11m19-11h19v11m57-20v9H99v11m19-11h19v11"/>
    <g fill="var(--bp-wash)">${[
      [80, 19],
      [42, 54],
      [118, 54],
      [23, 86],
      [61, 86],
      [99, 86],
      [137, 86],
    ]
      .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="7"/>`)
      .join(
        "",
      )}</g><path class="bp-ink" d="M80 26v11h38v11m0 13v8H99v10"/><circle cx="99" cy="86" r="3" fill="var(--mark)" stroke="none"/>`,
  ],
  [
    /anatom|bio|genetic|dna|health|stretch/,
    342,
    `<g transform="rotate(-26 80 54)"><path d="M58 9C58 35 102 30 102 54S58 73 58 99M102 9C102 35 58 30 58 54S102 73 102 99"/><path class="bp-ink" d="M60 15h40M67 23h26M67 40h26M60 49h40M60 58h40M67 67h26M67 85h26M60 93h40"/></g>`,
  ],
  [
    /arduino|circuit|electr|\bled\b|hardware|gpu|robot|uart|embedded/,
    187,
    `<rect x="48" y="22" width="64" height="64" rx="6"/><rect x="62" y="36" width="36" height="36" rx="3"/>${[34, 44, 54, 64, 74].map((y) => `<path d="M34 ${y}h14m64 0h14M${y + 26} 12v10m0 64v10"/>`).join("")}<path class="bp-ink" d="M82 42 71 57h10l-3 10 11-15H79Z"/><circle cx="56" cy="30" r="2"/>`,
  ],
  [
    /music|guitar|clef|note|sound|chord|rhythm|piano|tone|scale|morse/,
    311,
    `<path opacity=".5" d="M15 34H145M15 44H145M15 54H145M15 64H145M15 74H145"/><path d="M59 72V31l52-12v42M59 40l52-12"/><g fill="currentColor" transform="rotate(-18 80 54)"><ellipse cx="46" cy="65" rx="10" ry="6"/><ellipse cx="99" cy="71" rx="10" ry="6"/></g><path class="bp-ink" d="M121 76v16m-8-8h16M32 13v12m-6-6h12"/>`,
  ],
  [
    /chem|atom|molecul|laborator|titration|ph meter|oxidation|bond/,
    176,
    `<path d="M61 16h38M68 16v26L40 81q-5 10 7 10h66q12 0 7-10L92 42V16M57 58h46M72 30h7m-7 9h5"/><path class="bp-ink" d="M52 68q14-7 28 0t28 0"/><circle cx="67" cy="78" r="4"/><circle cx="89" cy="53" r="3"/><circle cx="109" cy="30" r="6"/><circle cx="120" cy="13" r="3"/>`,
  ],
  [
    /game|godot|sprite|player|platformer|animation/,
    233,
    `<path d="M15 84h68v12H15zM100 67h45v12h-45zM25 85v11m14-11v11m14-11v11m14-11v11m45-28v11m16-11v11"/><path d="M36 68V50h7V39h22v11h7v18h-9v-7H45v7ZM48 48v5m12-5v5"/><path stroke-dasharray="3 5" d="M69 32q36-31 52 22"/><path class="bp-ink" d="M122 22V9m-7 6h14M26 22v12m-6-6h12"/>`,
  ],
  [
    /physics|orbit|gravity|thermodynamic|\bmotion|force|energy/,
    251,
    `<g transform="rotate(-24 80 54)"><ellipse cx="80" cy="54" rx="68" ry="29"/><ellipse cx="80" cy="54" rx="50" ry="20" stroke-dasharray="3 4"/><circle cx="80" cy="54" r="12" fill="var(--bp-wash)"/><circle class="bp-ink" cx="80" cy="25" r="6" fill="var(--bp-wash)"/></g><path d="M31 19v16m-8-8h16m81 50v12m-6-6h12"/>`,
  ],
  [
    /econom|financ|business|statistic|corporate|process|market|data analysis|stock|series/,
    67,
    `<path d="M20 87h120M32 87V66h16v21m10 0V48h16v39m10 0V56h16v31m10 0V32h16v55"/><path class="bp-ink" d="m29 51 36-21 26 10 36-25m-14 0h14v14"/>`,
  ],
  [
    /\bart\b|design|draw|colour|color|sewing|fashion|creative/,
    28,
    `<path d="M30 21h100v66H30zM30 73l32-29 24 22 15-12 29 23M48 96h64"/><circle class="bp-ink" cx="101" cy="37" r="9"/><path d="m39 87 31-28m-18 28 25-22m-13 22 19-16"/>`,
  ],
  [
    /math|\bline|algebra|number|calcul|equation|geometr|arithmet|addition|integrat|theorem|angle|vector|proof/,
    219,
    `<path d="M19 79h122M43 96V11m-4 6 4-6 4 6m88 58 6 4-6 4M68 76v6m25-6v6m25-6v6M40 54h6m-6-25h6"/><path d="M20 87C69 87 66 21 139 21"/><path class="bp-ink" d="M34 94 122 13"/><path d="M86 46v33H43" stroke-dasharray="3 4"/>`,
  ],
  [
    /code|comput|software|program|rust|java|python|terminal|bash|devops|cloud|sql|data|react|function|linux|security|command/,
    203,
    `<rect x="24" y="17" width="112" height="75" rx="5"/><path d="M24 33h112M34 25h1m6 0h1m6 0h1M62 47 45 62l17 15m36-30 17 15-17 15"/><path class="bp-ink" d="m86 43-12 38"/>`,
  ],
  [
    /time|pomodoro|productiv|consistency|attention|meditat|planning|project/,
    86,
    `<circle cx="80" cy="58" r="36"/><path d="M72 11h16m-8 0v11m-32 1 7 8m57-8-7 8M80 28v5m0 50v5M50 58h5m50 0h5"/><path class="bp-ink" d="M80 39v19l15 10"/><circle cx="80" cy="58" r="3"/>`,
  ],
];

const book = `<path d="M80 32Q52 16 22 23v57q30-7 58 9 28-16 58-9V23q-30-7-58 9v57M34 38q16-3 32 4M34 50q16-3 32 4M34 62q16-3 32 4M94 54q16-7 32-4M94 66q16-7 32-4"/><path class="bp-ink" d="M100 22V9h16v31l-8-6-8 6Z"/>`;

export function preview(guide) {
  const title = guide.title.toLowerCase();
  const topic = guide.tags?.[0]?.slug || "";
  const plate =
    plates.find(([pattern]) => pattern.test(title)) ??
    plates.find(([pattern]) => pattern.test(topic));
  const hue = plate?.[1] ?? 244;
  const art =
    illustration(guide.slug) ||
    `<svg viewBox="0 0 160 108" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${plate?.[2] ?? book}</svg>`;
  const source =
    import.meta.env.BLUEPRINT_LIVE && guide.slug
      ? `data-cover="${esc(guide.slug)}"`
      : "";

  return `<span class="bp-preview" aria-hidden="true" style="--bp-hue:${hue}" ${source}>${art}</span>`;
}

async function coverURL(ctx, slug) {
  const guide = await ctx.get(`/guides/${encodeURIComponent(slug)}`);

  if (guide.content_access !== "allowed" || !guide.body) return;

  let image;
  marked.walkTokens(marked.lexer(guide.body), (token) => {
    if (image || token.type !== "image") return;
    if (
      /^https:\/\/[\w-]+\.supabase\.co\/storage\/v1\/object\/public\/media\//.test(
        token.href,
      )
    )
      image = token.href;
  });

  return image;
}

async function portraitURL(ctx, name) {
  const { profile } = await ctx.get(`/profiles/${encodeURIComponent(name)}`);

  if (profile.id) return `/api/avatar/${encodeURIComponent(profile.id)}`;
}

// Listings do not carry portrait IDs or guide media. Share lookups for the life of this page only.
export function watchMedia(ctx, viewport = null) {
  const scope = viewport ?? ctx.root;
  const lookups = new Map();

  async function show(target) {
    const { portrait, cover } = target.dataset;
    const key = portrait ? `person:${portrait}` : `guide:${cover}`;
    target.removeAttribute(portrait ? "data-portrait" : "data-cover");

    if (!lookups.has(key)) {
      const lookup = portrait
        ? portraitURL(ctx, portrait)
        : coverURL(ctx, cover);
      lookups.set(key, lookup);
      lookup.catch(() => lookups.delete(key));
    }

    const src = await lookups.get(key);

    if (!src || !target.isConnected || ctx.signal.aborted) return;

    const image = new Image();
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.onload = () => {
      if (target.isConnected) target.prepend(image);
    };
    image.src = src;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !target.isConnected) continue;

        observer.unobserve(target);
        show(target).catch((error) => {
          if (!ctx.signal.aborted)
            console.warn("Could not load preview", error);
        });
      }
    },
    { root: viewport },
  );
  ctx.signal.addEventListener("abort", () => observer.disconnect(), {
    once: true,
  });

  return () => {
    observer.disconnect();
    for (const node of scope.querySelectorAll("[data-portrait], [data-cover]"))
      observer.observe(node);
  };
}
