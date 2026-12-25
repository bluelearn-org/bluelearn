export const motionFigures = [
  [
    "adding-vectors-with-components",
    `<path d="M26 58H194V29M98 58V9H194V29" stroke-dasharray="4 4" opacity=".5"/><path d="M26 58L98 9l-11 1m11-1-5 10M98 9l96 20-8-7m8 7-10 3M98 54v8"/><path d="M26 58L194 29l-11-4m11 4-9 7" stroke="var(--mark)"/><circle cx="26" cy="58" r="3" fill="currentColor"/>`,
  ],
  [
    "forces-and-free-body-diagrams",
    `<rect x="94" y="25" width="32" height="20" fill="currentColor" fill-opacity=".14"/><path d="M110 35V5l-5 7m5-7 5 7M110 35v30l-5-7m5 7 5-7M110 35H62l8-6m-8 6 8 6"/><path d="M110 35h74l-9-6m9 6-9 6" stroke="var(--mark)"/><circle cx="110" cy="35" r="3" fill="currentColor"/>`,
  ],
  [
    "free-fall-and-the-acceleration-of-gravity",
    `<path d="M57 8v51l-5-7m5 7 5-7M82 5v54h117"/><path d="M82 8Q136 17.75 190 59" stroke="var(--mark)"/>${[
      8, 18, 35, 59,
    ]
      .map(
        (y, i) =>
          `<circle cx="37" cy="${y}" r="3.5" fill="currentColor"/><circle cx="${82 + i * 36}" cy="${y}" r="3" fill="var(--mark)"/>`,
      )
      .join("")}`,
  ],
  [
    "newton-s-law-of-gravitation",
    `<circle cx="43" cy="30" r="20" fill="currentColor" fill-opacity=".16"/><circle cx="177" cy="30" r="10" fill="currentColor" fill-opacity=".16"/><path d="M43 30h51l-9-6m9 6-9 6M177 30h-51l9-6m-9 6 9 6" stroke="var(--mark)"/><path d="M43 55v9m0-5h134m0-4v9"/><circle cx="43" cy="30" r="2" fill="currentColor"/><circle cx="177" cy="30" r="2" fill="currentColor"/>`,
  ],
  [
    "orbits-of-planets-and-satellites",
    `<ellipse cx="110" cy="35" rx="56" ry="28"/><path d="M61.5 35L143.6 12.6" stroke-dasharray="4 4"/><circle cx="61.5" cy="35" r="5" fill="var(--mark)"/><path d="M143.6 12.6l40 15-7-8m7 8-11 2" stroke="var(--mark)"/><circle cx="143.6" cy="12.6" r="4.5" fill="currentColor"/>`,
  ],
  [
    "uniform-circular-motion",
    `<circle cx="87" cy="35" r="25"/><path d="M107 20L87 35l4-8m-4 8 9-1M107 20l30 40-10-5m10 5-2-11" stroke="var(--mark)"/><path d="M99 26l6 8 8-6"/><circle cx="107" cy="20" r="4" fill="currentColor"/>`,
  ],
  [
    "angular-momentum",
    `<ellipse cx="110" cy="43" rx="64" ry="15" fill="currentColor" fill-opacity=".1"/><path d="M46 43h128M65 32.4l90 21.2M65 53.6l90-21.2M100 52l10 6-10 6M120 22l-10 6 10 6"/><path d="M110 43V5l-6 8m6-8 6 8" stroke="var(--mark)"/><circle cx="110" cy="43" r="3" fill="currentColor"/>`,
  ],
  [
    "momentum-and-impulse",
    `<path d="M19 8v50h82M121 8v50h82"/><path d="M38 58V16H81V58" fill="var(--mark)" fill-opacity=".2" stroke="var(--mark)"/><path d="M121 51h19l43-35h20"/><path d="M140 51V16h43v35z" stroke-dasharray="3 4" opacity=".45"/>`,
  ],
  [
    "elastic-and-inelastic-collisions",
    `<path d="M105 5v60" stroke-dasharray="3 5" opacity=".5"/>${[18, 52]
      .map(
        (y) =>
          `<g transform="translate(0 ${y})"><circle cx="24" r="8" fill="var(--mark)"/><path d="M36 0h32l-7-5m7 5-7 5"/><circle cx="81" r="8"/><circle cx="158" r="8"/></g>`,
      )
      .join(
        "",
      )}<circle cx="129" cy="18" r="8" fill="var(--mark)"/><circle cx="142" cy="52" r="8" fill="var(--mark)"/><path d="M170 18h32l-7-5m7 5-7 5M170 52h16l-7-5m7 5-7 5"/>`,
  ],
  [
    "kinetic-and-potential-energy",
    `<path d="M20 20h41c37 0 42 39 81 39h58"/><path d="M41 26v33m-6 0h80" stroke-dasharray="3 4"/><circle cx="41" cy="12" r="8" fill="currentColor" fill-opacity=".16"/><circle cx="146" cy="51" r="8" fill="var(--mark)"/><path d="M160 51h37l-8-6m8 6-8 6" stroke="var(--mark)"/>`,
  ],
  [
    "conservation-of-mechanical-energy",
    `<path d="M34 7Q110 39 186 7"/>${[0, 24, 32, 24, 0]
      .map(
        (kinetic, i) =>
          `<g transform="translate(${34 + i * 38} 0)"><circle cy="${7 + kinetic / 2}" r="3" fill="currentColor"/><rect x="-11" y="31" width="22" height="32" fill="currentColor" fill-opacity=".12"/><path d="M-10 63v-${kinetic}h20v${kinetic}z" stroke="none" fill="var(--mark)" fill-opacity=".8"/></g>`,
      )
      .join("")}`,
  ],
  [
    "hooke-s-law-and-springs",
    `<path d="M20 5v60M13 13l7-7m-7 20 7-7m-7 20 7-7m-7 20 7-7m-7 20 7-7"/><path d="M62 5v60" stroke-dasharray="3 4" opacity=".5"/>${[
      30, 60,
    ]
      .map((extension, i) => {
        const pitch = (30 + extension) / 5;
        const end = 62 + extension;

        return `<g transform="translate(0 ${18 + i * 34})"><path d="M20 0h6${`l${pitch / 4}-9 ${pitch / 2} 18 ${pitch / 4}-9`.repeat(5)}h6"/><rect x="${end}" y="-10" width="16" height="20" fill="currentColor" fill-opacity=".16"/><path d="M${end + 16} 0h${extension}l-7-5m7 5-7 5" stroke="var(--mark)"/></g>`;
      })
      .join("")}`,
  ],
  [
    "simple-harmonic-motion",
    `<circle cx="43" cy="35" r="23"/><path d="M20 35h180M43 12v46" stroke-dasharray="3 4" opacity=".5"/><path d="M43 35l19.92-11.5M80 12c11 0 20 11 30 23s19 23 30 23 20-11 30-23 19-23 30-23"/><path d="M43 23.5h57" stroke="var(--mark)" stroke-dasharray="4 3"/><circle cx="62.92" cy="23.5" r="3.5" fill="var(--mark)"/><circle cx="100" cy="23.5" r="3.5" fill="var(--mark)"/>`,
  ],
  [
    "the-simple-pendulum",
    `<path d="M86 8h48M110 8v50"/><path d="M70 38l40-30 40 30M70 38a50 50 0 0 0 80 0" stroke-dasharray="4 4"/><circle cx="110" cy="8" r="3" fill="currentColor"/><circle cx="70" cy="38" r="6"/><circle cx="150" cy="38" r="6"/><circle cx="110" cy="58" r="6" fill="var(--mark)"/>`,
  ],
  [
    "waves-on-a-string",
    `<path d="M18 38h184" stroke-dasharray="4 4" opacity=".5"/><path d="M18 38c8-11 14-19 23-19s15 8 23 19 14 19 23 19 15-8 23-19 14-19 23-19 15 8 23 19 14 19 23 19 15-8 23-19"/><path d="M66 12h42l-8-5m8 5-8 5M156 19v38m-5-31 5-7 5 7m-10 24 5 7 5-7" stroke="var(--mark)"/>`,
  ],
  [
    "standing-waves-and-resonance",
    `<path d="M20 20v30m180-30v30M20 35c20-31 40-31 60 0s40 31 60 0 40-31 60 0"/><path d="M20 35c20 31 40 31 60 0s40-31 60 0 40 31 60 0" stroke-dasharray="4 4"/>${[
      20, 80, 140, 200,
    ]
      .map((x) => `<circle cx="${x}" cy="35" r="3.5" fill="var(--mark)"/>`)
      .join("")}`,
  ],
  [
    "sound-waves-and-hearing",
    `<path d="M18 26h12l17-13v44L30 44H18zM30 26v18" fill="currentColor" fill-opacity=".14"/><path d="M169 30c-2-25 32-27 33-5 1 12-11 16-14 27-3 12-16 11-16 1M176 29c0-15 19-14 19-2 0 8-8 9-10 16m-11-8c9 0 9 10 2 10"/>${[
      70, 106, 142,
    ]
      .map(
        (x) =>
          `<path transform="translate(${x} 0)" d="M-11 23v24M-4 20v30M0 19v32M4 20v30M11 23v24" stroke="var(--mark)"/>`,
      )
      .join("")}`,
  ],
  [
    "the-doppler-effect",
    `${[1, 2, 3]
      .map(
        (t) =>
          `<circle cx="53" cy="35" r="${9 * t}"/><circle cx="${162 - 5 * t}" cy="35" r="${9 * t}"/>`,
      )
      .join(
        "",
      )}<circle cx="53" cy="35" r="3" fill="var(--mark)"/><circle cx="162" cy="35" r="3" fill="var(--mark)"/><path d="M162 35h37l-8-6m8 6-8 6" stroke="var(--mark)"/>`,
  ],
];
