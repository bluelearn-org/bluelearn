const sprout = `<path d="M0-7Q-1-16-10-15Q-9-7 0-7Q2-17 10-17Q10-9 0-7Z" fill="var(--mark)" stroke="var(--mark)"/><rect x="-10" y="-7" width="20" height="15" rx="6" fill="currentColor" fill-opacity=".14"/><path d="M-1-1v3m6-3v3" stroke-width="2.5"/>`;

const fox = `<path d="M-30-25L-10-15H10L30-25L26-3L31 8L10 19L0 27L-10 19L-31 8L-26-3Z" fill="currentColor" fill-opacity=".1"/><path d="M-26-3L-10-15L0 8L10-15L26-3M-31 8L-11 5L0 17L11 5L31 8"/>`;

const tree = `<path d="M34 34L58 11L82 34M22 57L34 34L46 57M70 57L82 34L94 57"/><g fill="currentColor"><circle cx="58" cy="11" r="5"/><circle cx="34" cy="34" r="5"/><circle cx="82" cy="34" r="5"/>${[22, 46, 70, 94].map((x) => `<circle cx="${x}" cy="57" r="5"/>`).join("")}</g>`;

const staff = `<path d="M17 19H203M17 27H203M17 35H203M17 43H203M17 51H203" stroke-width="1" opacity=".55"/>`;

function noteHead(x, y) {
  return `<ellipse cx="${x}" cy="${y}" rx="5" ry="3.2" transform="rotate(-20 ${x} ${y})"/>`;
}

export const playFigures = [
  [
    "game-development-introduction",
    `<path d="M56 61L95 31L116 47L134 33L166 61Z" fill="currentColor" fill-opacity=".09" stroke="none"/>
    <path d="M10 46H71L65 56H56L51 63H27L22 57H15ZM104 49H130L125 57H109ZM151 36H210L204 48H196L191 58H167L162 51H156Z" fill="currentColor" fill-opacity=".15"/>
    <path d="M13 51H68M154 42H207M34 46V26M34 36L26 30M34 33L41 25M48 46l-3-6m3 6 5-5M164 36l-4-5m4 5 3-7"/>
    <path d="M28 35C14 37 11 21 21 18C23 4 44 5 45 20C57 25 47 39 38 35" fill="currentColor" fill-opacity=".12"/>
    <g transform="translate(73 24) rotate(-9)">${sprout}<path d="M-5 8l-5 4h-4M5 8l5 3 3-3"/></g>
    <g stroke="var(--mark)" fill="var(--mark)"><path d="M101 13l4 6-4 6-4-6ZM124 6l4 6-4 6-4-6ZM147 11l4 6-4 6-4-6Z" fill-opacity=".25"/><path d="M180 8c8-5 13 5 23 0v12c-10 5-15-5-23 0Z"/></g><path d="M180 36V6"/>`,
  ],
  [
    "intro-to-game-engines",
    `<path d="M27 19H47Q55 19 57 29L61 45Q62 58 52 51L44 43H30L22 51Q12 58 13 45L17 29Q19 19 27 19Z" fill="currentColor" fill-opacity=".12"/><path d="M22 31h10m-5-5v10M45 33h.5m5-5h.5" stroke-width="3"/>
    <path d="M68 35h14l-5-5m5 5-5 5M142 35h14l-5-5m5 5-5 5"/>
    <path d="M107 9H115L116 16L121 18L127 14L132 19L128 25L130 30L137 31V39L130 40L128 45L132 51L127 56L121 52L116 54L115 61H107L106 54L101 52L95 56L90 51L94 45L92 40L85 39V31L92 30L94 25L90 19L95 14L101 18L106 16Z" fill="currentColor" fill-opacity=".12"/>
    <circle cx="111" cy="35" r="10" stroke="var(--mark)" fill="var(--mark)" fill-opacity=".22"/><path d="M165 24l20-11 20 11v23l-20 11-20-11ZM165 24l20 11 20-11M185 35v23"/><path d="M185 35l20-11v23l-20 11Z" stroke="none" fill="currentColor" fill-opacity=".2"/>`,
  ],
  [
    "setting-up-your-project",
    `<path d="M20 54V15H43L50 22H77V30M20 54L28 30H85L77 54Z" fill="currentColor" fill-opacity=".13"/><path d="M97 35H116M116 12V58M116 12H141M116 35H141M116 58H141"/>
    <path d="M151 5h25l7 7v7h-32ZM176 5v7h7M156 12h11M151 27h32v16h-32ZM151 43l9-9 6 6 7-8 10 11"/><circle cx="156" cy="31" r="1" fill="currentColor"/>
    <g stroke="var(--mark)"><path d="M159 62V53L178 50V59"/><g fill="var(--mark)">${noteHead(155, 62)}${noteHead(174, 59)}</g></g>`,
  ],
  [
    "sprites-and-assets",
    `<path d="M24 9H80V61H24ZM38 9V61M52 9V61M66 9V61M24 22H80M24 35H80M24 48H80" opacity=".3"/><path d="M24 18V9h9m38 0h9v9M24 52v9h9m38 0h9v-9"/>
    <g transform="translate(52 40) scale(1.45)">${sprout}<path d="M-6 8v3h-3M5 8v3h3"/></g><path d="M93 35h22l-7-7m7 7-7 7"/>
    <path d="M129 20h30v30h-30ZM134 25h20v20h-20ZM134 25l20 20m0-20-20 20" fill="currentColor" fill-opacity=".12"/><path d="M172 29l8-10h17l8 10-17 22ZM172 29h33M188 51l-7-22 7-10 8 10Z" stroke="var(--mark)" fill="var(--mark)" fill-opacity=".14"/>`,
  ],
  [
    "animating-sprites-with-sprite-sheets",
    `<path d="M14 8H206V56H14ZM62 8V56M110 8V56M158 8V56"/><path d="M62 8h48v48H62Z" stroke="none" fill="var(--mark)" fill-opacity=".11"/>
    <g transform="translate(38 44) scale(1.22 .8)">${sprout}<path d="M-6 8v4h-4M5 8v4h4"/></g>
    <g transform="translate(86 33) rotate(-8)">${sprout}<path d="M-6 8l-4 6h-4M5 8l3 6h4"/></g>
    <g transform="translate(134 29)">${sprout}<path d="M-6 8l-6 2-2-4M5 8l6 2 2-4"/></g>
    <g transform="translate(182 41) rotate(6)">${sprout}<path d="M-6 8l-3 4h-3M5 8v4h4"/></g><path d="M23 63H196l-4-4m4 4-4 4" stroke="var(--mark)"/>`,
  ],
  [
    "blender-character-creation",
    `<g transform="translate(56 34)">${fox}<path d="M-26-3L-11 5L-10-15M-11 5L0 8L11 5L10-15M11 5L26-3M-10 19L-11 5M10 19L11 5M0-15V27"/></g>
    <path d="M98 35h24l-7-7m7 7-7 7"/>
    <g transform="translate(164 34)">${fox}<path d="M-30-25L-10-15L-26-3ZM30-25L10-15L26-3ZM-10-15H10L0 8Z" fill="var(--mark)" fill-opacity=".32" stroke="none"/><path d="M-17-2l6 2m22 0 6-2" stroke-width="3"/><path d="M-5 12H5L0 18Z" fill="currentColor"/></g>`,
  ],
  [
    "designing-your-first-level",
    `<path d="M13 60V10H72V24H100V10H202V60H143V46H116V60Z" fill="currentColor" fill-opacity=".06"/><path d="M13 34H39V10M65 60V42H86M122 10V29H160V43M180 60V37"/>
    <circle cx="27" cy="48" r="5" fill="currentColor"/><path d="M35 48H52V33H109V37H151V50H170V20H183" stroke="var(--mark)" stroke-dasharray="3 4" stroke-width="2.5"/><path d="M186 30V15l11 5-11 5" stroke="var(--mark)" fill="var(--mark)"/>`,
  ],
  [
    "player-movement-and-physics",
    `<path d="M16 58H68M144 58H204M24 64l6-6m11 6 6-6m11 6 6-6M151 64l6-6m11 6 6-6m11 6 6-6"/>
    <path d="M48 50C81 3 143 3 176 50" stroke-dasharray="3 4"/><circle cx="48" cy="50" r="8" opacity=".55"/><circle cx="176" cy="50" r="8" opacity=".55"/>
    <circle cx="83" cy="21" r="8" fill="currentColor"/><path d="M91 18L126 5l-9-1m9 1-6 7M83 30v28l-6-7m6 7 6-7" stroke="var(--mark)" stroke-width="2.3"/>`,
  ],
  [
    "detecting-collisions-between-objects",
    `<path d="M58 9H121V44H58ZM99 26H162V61H99Z" fill="currentColor" fill-opacity=".1"/><path d="M99 26H121V44H99ZM99 35l9-9m-8 18 18-18m-8 18 11-11" fill="var(--mark)" fill-opacity=".25" stroke="var(--mark)"/>
    <path d="M17 26h30l-7-7m7 7-7 7M203 44h-30l7-7m-7 7 7 7"/>`,
  ],
  [
    "game-ai-systems-how-to-build-ai-behaviours",
    `<path d="M22 17L48 52L82 35" stroke-dasharray="3 4"/><circle cx="22" cy="17" r="5"/><circle cx="48" cy="52" r="5"/>
    <path d="M93 35L183 7Q202 35 183 63Z" fill="var(--mark)" fill-opacity=".1" stroke="var(--mark)"/><path d="M116 28q5 7 0 14M129 24q7 11 0 22" stroke="var(--mark)"/>
    <circle cx="90" cy="35" r="12" fill="currentColor"/><path d="M90 28l10 7-10 7Z" fill="var(--mark)" stroke="var(--mark)"/><path d="M90 6v7m0 5v.5" stroke="var(--mark)" stroke-width="3"/>
    <g transform="translate(166 37) scale(-1 1)">${sprout}<path d="M-6 8v4h-3M5 8v4h3"/></g>`,
  ],
  [
    "shipping-your-first-game",
    `<path d="M16 21L43 8L70 21V49L43 62L16 49ZM16 21L43 34L70 21M43 34V62" fill="currentColor" fill-opacity=".1"/><path d="M27 16L54 29V40L61 36V25L34 12Z" stroke="var(--mark)" fill="var(--mark)" fill-opacity=".25"/>
    <path d="M81 35h24l-7-7m7 7-7 7"/><rect x="116" y="12" width="59" height="38" rx="3"/><path d="M116 43H175M145 50v9m-13 0h26"/><rect x="184" y="20" width="22" height="39" rx="4"/><path d="M193 53h4"/><path d="M140 20l13 8-13 8ZM192 32l8 5-8 5Z" fill="var(--mark)" stroke="var(--mark)"/>`,
  ],
  [
    "variables-values-and-memory",
    `<path d="M16 28l15 15m0-15L16 43M43 35H66l-6-6m6 6-6 6"/><path d="M76 16H204V54H76ZM108 16V54M140 16V54M172 16V54"/><path d="M76 16H108V54H76Z" stroke="var(--mark)" fill="var(--mark)" fill-opacity=".15"/>
    <path d="M86 26h12l-9 18" stroke="var(--mark)" stroke-width="2.5"/><path d="M118 26h12l-8 8q9-1 8 5t-12 4M159 44V26l-10 13h14M182 30q2-6 8-4t2 9l-10 9h13"/>`,
  ],
  [
    "conditionals-and-boolean-logic-in-python",
    `<circle cx="23" cy="35" r="6" fill="currentColor"/><path d="M29 35H56l-6-6m6 6-6 6M56 35L88 8L120 35L88 62Z" fill="currentColor" fill-opacity=".1"/><path d="M81 27l15 8-15 8"/>
    <path d="M120 35H143V16H171l-5-5m5 5-5 5M180 16l6 6 12-13" stroke="var(--mark)" stroke-width="2.5"/><path d="M143 35V54H171l-5-5m5 5-5 5M182 48l12 12m0-12-12 12"/>`,
  ],
  [
    "writing-loops-in-python",
    `<path d="M14 35H35l-6-6m6 6-6 6M59 35H181M47 24V13H69l-6-6m6 6-6 6"/>
    <path d="M181 35V44Q181 57 168 57H60Q47 57 47 46l-5 5m5-5 5 5" stroke="var(--mark)"/>
    <path d="M35 35l12-11 12 11-12 11Z" fill="currentColor" fill-opacity=".16"/><g fill="currentColor">${[81, 106, 131, 156].map((x) => `<circle cx="${x}" cy="35" r="5"/>`).join("")}</g>`,
  ],
  [
    "data-structures-how-to-choose-structures",
    `<path d="M16 21V59H54V21M21 53H49V44H21ZM21 39H49V30H21Z" fill="currentColor" fill-opacity=".1"/><path d="M21 22H49V13H21ZM78 27h14v17H78Z" stroke="var(--mark)" fill="var(--mark)" fill-opacity=".23"/>
    <path d="M73 22H134M73 49H134M98 27h14v17H98ZM118 27h14v17H118ZM163 35L182 13L201 35M152 56L163 35L174 56"/>
    <g fill="currentColor"><circle cx="163" cy="35" r="5"/><circle cx="201" cy="35" r="5"/><circle cx="152" cy="56" r="5"/><circle cx="174" cy="56" r="5"/></g><circle cx="182" cy="13" r="5" fill="var(--mark)" stroke="var(--mark)"/>`,
  ],
  [
    "breadth-first-and-depth-first-search",
    `${tree}<g transform="translate(104 0)">${tree}</g>
    <g stroke="var(--mark)" fill="var(--mark)"><path d="M34 34L58 11L82 34M162 11L138 34L126 57" stroke-width="3" fill="none"/><circle cx="58" cy="11" r="5"/><circle cx="34" cy="34" r="5"/><circle cx="82" cy="34" r="5"/><circle cx="162" cy="11" r="5"/><circle cx="138" cy="34" r="5"/><circle cx="126" cy="57" r="5"/></g>`,
  ],
  [
    "shortest-paths-with-dijkstra-s-algorithm",
    `<path d="M26 35L110 57L194 35M61 52h8l-5 5q6 0 5 4t-8 2M151 52h9l-6 12"/><circle cx="110" cy="57" r="5" fill="currentColor"/>
    <g stroke="var(--mark)"><path d="M26 35L85 11H140L194 35" stroke-width="3"/><path d="M43 9q1-5 6-3t-1 7l-5 4h9M109 23l4-3v11M169 9q1-5 6-3t-1 7l-5 4h9"/><g fill="var(--mark)"><circle cx="26" cy="35" r="6"/><circle cx="85" cy="11" r="5"/><circle cx="140" cy="11" r="5"/><circle cx="194" cy="35" r="6"/></g></g>`,
  ],
  [
    "adding-sound-effects-and-music",
    `<path d="M14 27H26L42 13V57L26 43H14ZM26 27V43" fill="currentColor" fill-opacity=".12"/><path d="M51 26q8 9 0 18M58 19q15 16 0 32"/>
    <path d="M76 35h8l4-13 5 27 6-42 6 56 5-41 5 26 5-20 4 13 4-6h11" stroke="var(--mark)" stroke-width="2.4"/>
    <path d="M163 50V21L195 14V43"/><path d="M163 27L195 20V14L163 21Z" fill="currentColor"/><g fill="currentColor">${noteHead(159, 51)}${noteHead(191, 44)}</g>`,
  ],
  [
    "understanding-note-durations-and-rests",
    `${staff}<path d="M17 19v32M203 19v32M56 42V13M113 42V13"/>${noteHead(52, 43)}<g fill="currentColor">${noteHead(109, 43)}</g><path d="M160 17l8 10-7 9 8 9q-16-7-8 6" stroke-width="3.5"/><path d="M168 27l-4 12-3-3Z" fill="currentColor"/>`,
  ],
  [
    "how-time-signatures-organize-the-beat",
    `${staff}<path d="M23 20q12-3 7 4l-4 2q8 0 5 5-2 3-8 1M30 50V37l-8 9h11M43 19v32M123 19v32M203 19v32"/>
    ${[59, 85, 111, 139, 165, 191].map((x, i) => `<g color="${i % 3 === 0 ? "var(--mark)" : "inherit"}" stroke="currentColor" fill="currentColor">${noteHead(x, 43)}<path d="M${x + 4} 42V14"/></g>`).join("")}`,
  ],
  [
    "syncopation-and-off-beat-rhythms",
    `<path d="M17 51H203M26 44v14M72 44v14M118 44v14M164 44v14"/><path d="M49 47v8M95 47v8M141 47v8M187 47v8" stroke="var(--mark)"/>
    ${[26, 72, 118, 164].map((x) => `<g transform="translate(${x} 0)"><path d="M4 34V12H27V34"/><path d="M4 16H27V12H4Z" fill="currentColor"/><g fill="currentColor">${noteHead(0, 35)}</g><g fill="var(--mark)" stroke="var(--mark)">${noteHead(23, 35)}<path d="M14 21l9 3-9 3" fill="none"/></g></g>`).join("")}`,
  ],
  [
    "writing-your-first-chord-progression",
    `<g transform="translate(0 -4)">${staff}<path d="M17 19V51M203 19V51M31 59H49M172 59H190"/>
    ${[59, 47, 43, 59]
      .map((y, i) => {
        const x = 40 + i * 47;
        return `${noteHead(x, y - 16)}${noteHead(x, y - 8)}<g stroke="var(--mark)">${noteHead(x, y)}</g>`;
      })
      .join("")}</g>`,
  ],
  [
    "writing-a-melody-over-chords",
    `<path d="M21 45H61V63H21ZM67 45H107V63H67ZM113 45H153V63H113ZM159 45H199V63H159Z" fill="currentColor" fill-opacity=".12"/><path d="M21 51H61M21 57H61M67 51H107M67 57H107M113 51H153M113 57H153M159 51H199M159 57H199"/>
    <path d="M29 32Q63 4 87 19T133 16Q158 1 186 32" stroke="var(--mark)" stroke-dasharray="2 4"/><g stroke="var(--mark)" fill="var(--mark)">${noteHead(29, 32)}${noteHead(54, 17)}${noteHead(87, 19)}${noteHead(110, 26)}${noteHead(133, 16)}${noteHead(158, 13)}${noteHead(186, 32)}</g>`,
  ],
  [
    "orchestration-basics",
    `<g transform="translate(40 40) rotate(28)"><path d="M-3-12C-17-16-19-5-11 0Q-7 4-14 7C-29 28 29 28 14 7Q7 4 11 0C19-5 17-16 3-12Z" fill="currentColor" fill-opacity=".12"/><path d="M-3-12V-34H3V-12L0 15ZM-6-30H6M-6-25H6M-7 5H7"/></g>
    <path d="M75 46L129 15L134 24L80 55ZM84 41L89 50M120 20L125 29"/><path d="M94 41l.5-.3m7-4 .5-.3m7-4 .5-.3m7-4 .5-.3" stroke-width="3"/>
    <ellipse cx="177" cy="34" rx="25" ry="7" fill="currentColor" fill-opacity=".12"/><path d="M152 34V53C152 62 202 62 202 53V34M153 37L164 58L177 41L190 58L201 37"/><path d="M150 11L181 32M203 9L171 33" stroke="var(--mark)" stroke-width="2.7"/>`,
  ],
];
