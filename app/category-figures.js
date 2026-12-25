const leaf = `<path d="M0 0C5-9 16-13 26-11C21-2 11 2 0 0Z"/><path d="M0 0C9-4 17-8 26-11" stroke-width="1.2"/>`;

export const categoryFigures = new Map([
  [
    "bluelearn",
    `<path d="M110 18C101 11 88 9 75 12V58C88 55 101 56 110 62C119 56 132 55 145 58V12C132 9 119 11 110 18Z" fill="currentColor" fill-opacity=".1"/><path d="M110 18V62"/><path d="M81 22c7-2 15-1 22 2M81 30c7-2 15-1 22 2M81 38c7-2 15-1 22 2M81 46c7-2 15-1 22 2M117 24c4-1 7-2 10-2M117 32c4-1 7-2 10-2M117 40c4-1 7-2 10-2M117 48c4-1 7-2 10-2" stroke-width="1" opacity=".55"/><path d="M132 11V66l4-4 4 4V10" fill="var(--mark)" stroke="var(--mark)"/>`,
  ],
  [
    "mathematics",
    `<path d="M30 28H60V58H30Z" fill="currentColor" fill-opacity=".14"/><path d="M30 28L42 16H72L60 28M60 58L72 46V16"/><path d="M30 58L42 46H72M42 46V16" stroke-dasharray="3 3" opacity=".6"/><circle cx="110" cy="37" r="22"/><path d="M88 37A22 7 0 0 0 132 37"/><path d="M88 37A22 7 0 0 1 132 37" stroke-dasharray="3 3" opacity=".6"/><path d="M110 37L125.6 21.4" stroke="var(--mark)"/><circle cx="110" cy="37" r="2.5" fill="var(--mark)" stroke="none"/><path d="M168 10L146 54L176 61Z" fill="currentColor" fill-opacity=".14"/><path d="M168 10L194 48L176 61M146 54L176 61"/><path d="M146 54L194 48" stroke-dasharray="3 3" opacity=".6"/>`,
  ],
  [
    "computing",
    `<rect x="87" y="12" width="46" height="46" rx="3" fill="currentColor" fill-opacity=".14"/><rect x="99" y="24" width="22" height="22" rx="1" stroke="var(--mark)"/><path d="M79 20h8m-8 10h8m-8 10h8m-8 10h8M133 20h8m-8 10h8m-8 10h8m-8 10h8M95 4v8m10-8v8m10-8v8m10-8v8M95 58v8m10-8v8m10-8v8m10-8v8"/><circle cx="93" cy="18" r="1.6" fill="currentColor" stroke="none"/>`,
  ],
  [
    "games",
    `<path d="M90 12H130C140 12 146 20 148 32L151 52C153 62 143 66 137 58L129 47H91L83 58C77 66 67 62 69 52L72 32C74 20 80 12 90 12Z" fill="currentColor" fill-opacity=".14"/><path d="M85 22h6v5h5v6h-5v5h-6v-5h-5v-6h5Z"/><path d="M104 24h4m4 0h4"/><circle cx="101" cy="39" r="5"/><circle cx="119" cy="39" r="5"/><g fill="currentColor"><circle cx="132" cy="23" r="3.2"/><circle cx="125" cy="30" r="3.2"/><circle cx="132" cy="37" r="3.2"/></g><circle cx="139" cy="30" r="3.2" fill="var(--mark)" stroke="var(--mark)"/>`,
  ],
  [
    "physics",
    `<ellipse cx="110" cy="35" rx="36" ry="12"/><ellipse cx="110" cy="35" rx="36" ry="12" transform="rotate(60 110 35)"/><ellipse cx="110" cy="35" rx="36" ry="12" transform="rotate(120 110 35)"/><circle cx="110" cy="35" r="6" fill="var(--mark)" stroke="var(--mark)"/><g fill="currentColor"><circle cx="146" cy="35" r="3"/><circle cx="89.5" cy="15" r="3"/><circle cx="102.9" cy="62.7" r="3"/></g>`,
  ],
  [
    "chemistry",
    `<path d="M46 20L59 27.5V42.5L46 50L33 42.5V27.5ZM59 27.5L72 20L85 27.5V42.5L72 50L59 42.5"/><circle cx="72" cy="35" r="8" opacity=".6"/><path d="M136.1 44L130 58Q128 62 133 62H167Q172 62 170 58L163.9 44Z" fill="currentColor" fill-opacity=".18" stroke="none"/><path d="M144 8V26L130 58Q128 62 133 62H167Q172 62 170 58L156 26V8M140 8h20"/><path d="M136.1 44H163.9" stroke="var(--mark)"/><g fill="currentColor"><circle cx="145" cy="53" r="2.5"/><circle cx="155" cy="49" r="2"/><circle cx="150" cy="36" r="1.8"/></g>`,
  ],
  [
    "life",
    `<path d="M52 30C44 24 32 27 32 40C32 53 41 60 47 60C49 60 51 59 52 59C53 59 55 60 57 60C63 60 72 53 72 40C72 27 60 24 52 30Z" fill="currentColor" fill-opacity=".14"/><path d="M52 30Q52 24 55 20"/><path d="M84 62Q110 48 136 62Z" fill="currentColor" fill-opacity=".14"/><path d="M110 56V14"/><g fill="currentColor" fill-opacity=".14"><g transform="translate(110 46) scale(-1 1)">${leaf}</g><g transform="translate(110 34)">${leaf}</g></g><path d="M110 14c-5-3-6-8-2-11c4 3 4 8 2 11Z" fill="var(--mark)" stroke="var(--mark)"/><path d="M146 42C146 26 190 26 190 42Z" fill="currentColor" fill-opacity=".14"/><path d="M160 42V58Q160 62 164 62H172Q176 62 176 58V42"/><g fill="currentColor" fill-opacity=".45" stroke="none"><circle cx="159" cy="36" r="3"/><circle cx="171" cy="32" r="2.5"/><circle cx="181" cy="37" r="2.5"/></g>`,
  ],
  [
    "music",
    `<rect x="56" y="8" width="68" height="56" rx="2"/><path d="M64.5 8V64M73 8V64M81.5 8V64M90 8V64M98.5 8V64M107 8V64M115.5 8V64" stroke-width="1.2"/><rect x="73" y="8" width="8.5" height="56" fill="var(--mark)" fill-opacity=".5" stroke="none"/><g fill="currentColor">${[
      64.5, 73, 90, 98.5, 107,
    ]
      .map((x) => `<rect x="${x - 2.5}" y="8" width="5" height="35" rx="1"/>`)
      .join(
        "",
      )}</g><g fill="currentColor"><ellipse cx="156" cy="54" rx="6" ry="4.2" transform="rotate(-20 156 54)"/><ellipse cx="180" cy="50" rx="6" ry="4.2" transform="rotate(-20 180 50)"/></g><path d="M161.5 52V22M185.5 48V18"/><path d="M161.5 22L185.5 18" stroke-width="4"/>`,
  ],
  [
    "art",
    `<path d="M84 62C70 58 64 46 66 34C68 18 84 10 102 10C122 10 138 20 138 32C138 42 128 44 122 42C114 40 110 48 116 54C120 59 112 64 100 64C94 64 89 63 84 62Z" fill="currentColor" fill-opacity=".1"/><ellipse cx="80" cy="44" rx="5" ry="4"/><circle cx="83" cy="27" r="5.5" fill="var(--mark)" stroke="var(--mark)"/><circle cx="101" cy="20" r="5.5" fill="currentColor" fill-opacity=".6"/><circle cx="120" cy="23" r="5.5" fill="currentColor" fill-opacity=".3"/><circle cx="98" cy="38" r="5.5" fill="currentColor"/><path d="M188 6L164 44" stroke-width="3"/><path d="M164 44l-4-3c-5 6-7 13-8 20c7-2 13-6 17-12Z" fill="var(--mark)" stroke="var(--mark)"/>`,
  ],
  [
    "mind",
    `<path d="M110 16C119 27 119 44 110 53C101 44 101 27 110 16Z" fill="currentColor" fill-opacity=".14"/><path d="M110 53C96 51 86 41 83 28C96 30 106 39 110 53ZM110 53C124 51 134 41 137 28C124 30 114 39 110 53Z" fill="currentColor" fill-opacity=".1"/><path d="M110 53C94 55 78 51 69 43C84 40 100 45 110 53ZM110 53C126 55 142 51 151 43C136 40 120 45 110 53Z"/><path d="M76 60q8-3 17 0t17 0t17 0t17 0M90 66q7-3 13 0t14 0t13 0" opacity=".6"/><path d="M136 2L138 8L144 10L138 12L136 18L134 12L128 10L134 8Z" fill="var(--mark)" stroke="var(--mark)" stroke-width="1"/>`,
  ],
  [
    "business",
    `<rect x="60" y="20" width="60" height="44" rx="4" fill="currentColor" fill-opacity=".14"/><path d="M80 20v-6q0-4 4-4h12q4 0 4 4v6M60 36H120"/><rect x="84" y="31" width="12" height="9" rx="1" fill="var(--mark)" stroke="var(--mark)"/><ellipse cx="150" cy="30" rx="15" ry="5" fill="currentColor" fill-opacity=".14"/><path d="M135 30V58A15 5 0 0 0 165 58V30M135 37A15 5 0 0 0 165 37M135 44A15 5 0 0 0 165 44M135 51A15 5 0 0 0 165 51"/>`,
  ],
  [
    "general",
    `<circle cx="110" cy="35" r="29" opacity=".35"/><circle cx="110" cy="35" r="19" fill="currentColor" fill-opacity=".06" opacity=".65"/><circle cx="110" cy="35" r="9" fill="currentColor" fill-opacity=".14"/><circle cx="110" cy="35" r="2.8" fill="var(--mark)" stroke="var(--mark)"/>`,
  ],
]);
