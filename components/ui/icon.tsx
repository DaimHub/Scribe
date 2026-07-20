import type { SolarIcon } from "@/lib/solar-icons";

// Re-exported so call sites need a single import: `import { Icon, PinIcon } from "@/components/ui/icon"`.
export * from "@/lib/solar-icons";

type IconProps = Omit<React.SVGProps<SVGSVGElement>, "children"> & {
  icon: SolarIcon;
  /** Overrides the icon's own stroke width. Ignored by icons whose artwork
   * mixes several stroke widths on purpose (see scripts/gen-solar-icons.mjs). */
  strokeWidth?: number;
  /** The artwork is the icon body, so children are never rendered. */
  children?: never;
};

/**
 * Renders a Solar icon. Bodies are build-time-vendored SVG from
 * @iconify-json/solar (CC BY 4.0) — see scripts/gen-solar-icons.mjs.
 */
function Icon({ icon, strokeWidth, children: _dropped, ...props }: IconProps) {
  // `children` must never reach the <svg>: React throws "Can only set one of
  // `children` or `props.dangerouslySetInnerHTML`" (error #60) if both are set.
  // Call sites can't pass any (children?: never), but wrappers inject them at
  // runtime — base-ui's <Select.Icon render={<Icon/>}> merges its own default
  // chevron in as children. Dropping them here keeps every `render=` slot safe.
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={24}
      height={24}
      viewBox="0 0 24 24"
      fill="none"
      color="currentColor"
      // ponytail: only hoisted-stroke icons react to strokeWidth; the rest keep
      // their baked-in widths rather than us rewriting artwork at runtime.
      strokeWidth={icon.hoistedStroke ? (strokeWidth ?? 1.5) : undefined}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: icon.body }}
      {...props}
    />
  );
}

export { Icon };
