import { svgShaderFilterId, type Document, type Node } from "@paprika/core";

export interface ShaderFilterEntry {
  id: string;
  texture: number;
  glass: number;
  distortion: number;
}

type EffectFilter = { texture?: number; glass?: number; distortion?: number } | undefined;

function pct(v: number | undefined): number {
  if (v === undefined || v <= 0) return 0;
  return Math.round(Math.max(0, Math.min(1, v)) * 100);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function collectShaderFilters(doc: Document): ShaderFilterEntry[] {
  const seen = new Set<string>();
  const out: ShaderFilterEntry[] = [];
  const visitFilter = (fx: EffectFilter) => {
    const id = svgShaderFilterId(fx);
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push({ id, texture: pct(fx?.texture), glass: pct(fx?.glass), distortion: pct(fx?.distortion) });
  };
  for (const n of Object.values(doc.nodes) as Node[]) {
    if (!n) continue;
    if ("filter" in n) visitFilter(n.filter as EffectFilter);
    if ("backdropFilter" in n) visitFilter(n.backdropFilter as EffectFilter);
  }
  return out;
}

export function sameShaderFilters(a: readonly ShaderFilterEntry[], b: readonly ShaderFilterEntry[]): boolean {
  return a.length === b.length && a.every((item, i) => item.id === b[i]?.id);
}

export function ShaderFilterDefs({ filters }: { filters: readonly ShaderFilterEntry[] }) {
  if (filters.length === 0) return null;
  return (
    <svg
      width={0}
      height={0}
      aria-hidden="true"
      data-paprika-shader-defs=""
      style={{ position: "absolute", pointerEvents: "none" }}
    >
      <defs>
        {filters.map((fx) => {
          let cur = "SourceGraphic";
          const distNode =
            fx.distortion > 0 ? (
              <>
                <feTurbulence
                  type="turbulence"
                  baseFrequency={String(round2(0.012 + (fx.distortion / 100) * 0.028))}
                  numOctaves={2}
                  seed={42}
                  result="paprika-dist-n"
                />
                <feDisplacementMap
                  in={cur}
                  in2="paprika-dist-n"
                  scale={round2((fx.distortion / 100) * 48)}
                  xChannelSelector="R"
                  yChannelSelector="B"
                  result="paprika-dist-o"
                />
              </>
            ) : null;
          if (fx.distortion > 0) cur = "paprika-dist-o";
          const glassNode =
            fx.glass > 0 ? (
              <>
                <feTurbulence
                  type="turbulence"
                  baseFrequency="0.025 0.08"
                  numOctaves={2}
                  seed={19}
                  result="paprika-glass-n"
                />
                <feGaussianBlur
                  in={cur}
                  stdDeviation={round2(0.5 + (fx.glass / 100) * 2.5)}
                  result="paprika-glass-b"
                />
                <feDisplacementMap
                  in="paprika-glass-b"
                  in2="paprika-glass-n"
                  scale={round2((fx.glass / 100) * 26)}
                  xChannelSelector="R"
                  yChannelSelector="G"
                  result="paprika-glass-o"
                />
              </>
            ) : null;
          if (fx.glass > 0) cur = "paprika-glass-o";
          const texNode =
            fx.texture > 0 ? (
              <>
                <feTurbulence
                  type="fractalNoise"
                  baseFrequency="0.65"
                  numOctaves={3}
                  seed={7}
                  result="paprika-tex-n"
                />
                <feDiffuseLighting
                  in="paprika-tex-n"
                  surfaceScale={round2(0.4 + (fx.texture / 100) * 2.4)}
                  lightingColor="white"
                  result="paprika-tex-l"
                >
                  <feDistantLight azimuth={45} elevation={58} />
                </feDiffuseLighting>
                <feComposite in="paprika-tex-l" in2="SourceAlpha" operator="in" result="paprika-tex-m" />
                <feBlend in={cur} in2="paprika-tex-m" mode="multiply" result="paprika-tex-o" />
              </>
            ) : null;
          return (
            <filter
              key={fx.id}
              id={fx.id}
              x="-20%"
              y="-20%"
              width="140%"
              height="140%"
              colorInterpolationFilters="sRGB"
            >
              {distNode}
              {glassNode}
              {texNode}
            </filter>
          );
        })}
      </defs>
    </svg>
  );
}
