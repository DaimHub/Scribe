#!/usr/bin/env node
// Regenerates lib/solar-icons.ts from @iconify-json/solar (CC BY 4.0), plus a
// few glyphs from @iconify-json/hugeicons (MIT) — see HUGEICONS below.
//
// We vendor the SVG bodies at build time instead of shipping @iconify/react:
// the app runs from file:// in the packaged Electron build, where Iconify's
// runtime icon API is unreachable. Both packages are devDependencies; only the
// generated file ships.
//
// To add an icon: add its base name to the right list below, run
// `node scripts/gen-solar-icons.mjs`, then import the generated `<Name>Icon`
// from "@/components/ui/icon".
// Browse: https://icon-sets.iconify.design/solar/ and .../hugeicons/

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

// Solar base names (the "-linear" variant is what we render). Keep sorted.
const ICONS = [
  "add-folder", "align-left", "alt-arrow-down",
  "alt-arrow-left", "alt-arrow-right", "alt-arrow-up",
  "bolt", "branching-paths-up", "bug",
  "calendar", "chart-square", "check-circle",
  "checklist-minimalistic", "code", "code-square",
  "command", "copy", "cpu-bolt",
  "danger-circle", "diskette", "document-text",
  "file", "filter", "folder",
  "folder-with-files", "hamburger-menu", "history",
  "info-circle", "link", "list",
  "magic-stick", "magic-stick-3", "magnifer",
  "magnifer-zoom-in", "magnifer-zoom-out", "map-point",
  "menu-dots", "microphone", "monitor",
  "moon", "notes", "palette",
  "pause", "pen", "pen-new-square",
  "pin", "play", "plug-circle",
  "question-circle", "record", "refresh",
  "restart", "settings", "sidebar-minimalistic",
  "soundwave", "square-arrow-right-up", "stars",
  "stop-circle", "sun", "tag",
  "text", "transfer-horizontal", "translation",
  "trash-bin-trash", "undo-left", "user-check",
  "user-circle", "user-plus", "user-speak",
  "users-group-rounded", "users-group-two-rounded", "videocamera",
  "volume-cross", "volume-loud", "volume-small",
  "waterdrop", "widget",
];

/**
 * Solar's design language always encloses its glyphs: across all 1234 icons it
 * has no bare X, checkmark or plus — only close-circle / check-circle /
 * add-circle. Circling a dialog's close button or a menu's tick is wrong, so
 * those three come from Hugeicons, which matches Solar's linear variant exactly
 * (24px, 1.5 stroke, rounded caps). Keep this list as small as it can be — the
 * point is one coherent icon language, not a pick-and-mix.
 */
const HUGEICONS = ["cancel-01", "plus-sign", "tick-02"];

const SETS = [
  { label: "Solar", pkg: "@iconify-json/solar/icons.json", names: ICONS, suffix: "-linear" },
  { label: "Hugeicons", pkg: "@iconify-json/hugeicons/icons.json", names: HUGEICONS, suffix: "" },
];

const pascal = (base) =>
  base
    .split("-")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("") + "Icon";

for (const set of SETS) {
  set.data = JSON.parse(readFileSync(require.resolve(set.pkg), "utf8"));
  const missing = set.names.filter((b) => !set.data.icons[`${b}${set.suffix}`]);
  if (missing.length) {
    console.error(`Unknown ${set.label} icons: ${missing.join(", ")}`);
    process.exit(1);
  }
}

const byName = {};
for (const set of SETS) {
  for (const b of set.names) (byName[pascal(b)] ??= []).push(`${set.label}:${b}`);
}
const dupes = Object.entries(byName).filter(([, v]) => v.length > 1);
if (dupes.length) {
  console.error(`Export name collision: ${JSON.stringify(dupes)}`);
  process.exit(1);
}

/** Number of top-level elements in an SVG body fragment. */
const rootCount = (body) => {
  let depth = 0, roots = 0;
  for (const [, close, , , selfClose] of body.matchAll(/<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/g)) {
    if (close) depth--;
    else {
      if (depth === 0) roots++;
      if (!selfClose) depth++;
    }
  }
  return roots;
};

/**
 * The <Icon> strokeWidth prop reaches the artwork by inheritance from the <svg>,
 * which only works once the body stops declaring a width of its own. Lifting it is
 * only *equivalent* when a single root element declares the body's one and only
 * stroke-width: the root then inherits the same value straight back from the <svg>,
 * and its descendants inherit from the root exactly as before.
 *
 * Anything else keeps its artwork verbatim and ignores the prop. That matters —
 * e.g. solar:magic-stick-3-linear strokes its sparkles at the SVG default of 1 via a
 * <g> that sets `stroke` but no `stroke-width`, so hoisting 1.5 onto the <svg> would
 * silently thicken them. Judging by declared widths alone cannot see that.
 */
const hoist = (body) => {
  const root = body.match(/^<([a-zA-Z]+)([^>]*?)\/?>/);
  const widths = [...body.matchAll(/stroke-width="([^"]+)"/g)];
  const ok =
    !!root &&
    rootCount(body) === 1 &&
    widths.length === 1 &&
    widths[0][1] === "1.5" &&
    /stroke-width="1\.5"/.test(root[2]);
  return ok
    ? { body: body.replace(' stroke-width="1.5"', ""), hoistedStroke: true }
    : { body, hoistedStroke: false };
};

// Self-check for hoist(); runs on every generate. `node --test`-free on purpose.
{
  const eq = (actual, expected, what) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`hoist() self-check failed — ${what}\n  got:  ${JSON.stringify(actual)}\n  want: ${JSON.stringify(expected)}`);
    }
  };
  // root <g> owns the only width -> equivalent to move it onto the <svg>
  eq(hoist('<g fill="none" stroke="currentColor" stroke-width="1.5"><circle r="10"/></g>'),
    { body: '<g fill="none" stroke="currentColor"><circle r="10"/></g>', hoistedStroke: true },
    "root <g> with the sole width should hoist");
  // magic-stick-3 shape: <g> strokes but sets no width, so a bare child renders at 1
  eq(hoist('<g fill="none" stroke="currentColor"><path stroke-width="1.5" d="a"/><path d="b"/></g>').hoistedStroke,
    false, "width declared on children, not the root, must NOT hoist");
  // sibling roots: the first element's width does not reach the second
  eq(hoist('<path stroke-width="1.5" d="a"/><path d="b"/>').hoistedStroke,
    false, "sibling root elements must NOT hoist");
  // deliberate multi-width artwork
  eq(hoist('<g stroke-width="1.5"><path stroke-width="2" d="a"/></g>').hoistedStroke,
    false, "mixed widths must NOT hoist");
  // single self-closing root
  eq(hoist('<path stroke-width="1.5" d="a"/>'),
    { body: '<path d="a"/>', hoistedStroke: true },
    "lone root element should hoist");
}

const entries = SETS.flatMap((set) =>
  set.names.map((base) => ({
    name: pascal(base),
    source: `${set.label} \`${base}${set.suffix}\``,
    ...hoist(set.data.icons[`${base}${set.suffix}`].body),
  })),
).sort((a, b) => a.name.localeCompare(b.name));

const out = `// GENERATED by scripts/gen-solar-icons.mjs — do not edit by hand.
// Solar icon set (https://github.com/480-Design/Solar-Icon-Set), CC BY 4.0.
// A few bare glyphs Solar doesn't have come from Hugeicons (MIT) — each export
// says which set it came from.

export type SolarIcon = {
  body: string;
  /** Whether stroke-width was lifted out of the body onto the <svg>, letting
   * the <Icon strokeWidth> prop take effect. */
  hoistedStroke: boolean;
};

${entries
  .map(
    ({ name, source, body, hoistedStroke }) =>
      `/** ${source} */\nexport const ${name}: SolarIcon = {\n  body: ${JSON.stringify(body)},\n  hoistedStroke: ${hoistedStroke},\n};`,
  )
  .join("\n\n")}
`;

writeFileSync(new URL("../lib/solar-icons.ts", import.meta.url), out);
console.log(
  `Wrote lib/solar-icons.ts — ${entries.length} icons, ` +
    `${entries.filter((e) => !e.hoistedStroke).length} with baked-in stroke widths.`,
);
