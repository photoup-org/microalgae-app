import { applyTransform, type CalibrationPoint, type Transform } from "@/lib/calibration-transform";

const W = 380;
const H = 240;
const PAD = { top: 24, right: 14, bottom: 38, left: 44 };
const SAMPLES = 60;

interface Curve {
    points: CalibrationPoint[];
    config: Transform | null;
}

/** About `count` round values covering [lo, hi]. */
function ticks(lo: number, hi: number, count: number): number[] {
    const rough = (hi - lo) / count;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = ([1, 2, 5].find((s) => s * power >= rough) ?? 10) * power;
    const out: number[] = [];
    for (let i = Math.ceil(lo / step); i * step <= hi; i++) out.push(Number((i * step).toPrecision(6)));
    return out;
}

function padded(values: number[], fraction: number): [number, number] {
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const pad = (hi - lo) * fraction || 0.5;
    return [lo - pad, hi + pad];
}

/**
 * Raw sensor volts against the value they are read as.
 *
 * Earlier calibrations are drawn faintly behind the main one, so a probe that is
 * drifting shows as a fan of lines instead of numbers to compare by hand.
 */
export function CalibrationCurve({
    main,
    previous = [],
    highlighted,
    color,
    unit,
    label,
}: {
    main: Curve | null;
    previous?: (Curve & { id: string })[];
    /** Id of the earlier calibration to bring forward. */
    highlighted?: string | null;
    color: string;
    unit: string;
    label: string;
}) {
    const all = [...(main ? [main] : []), ...previous].filter((c) => c.points.length > 0);
    if (all.length === 0) return null;

    const [x0, x1] = padded(all.flatMap((c) => c.points.map((p) => p.raw)), 0.08);
    const [y0, y1] = padded(all.flatMap((c) => c.points.map((p) => p.reference)), 0.12);
    const x = (v: number) => PAD.left + ((v - x0) / (x1 - x0)) * (W - PAD.left - PAD.right);
    const y = (v: number) => H - PAD.bottom - ((v - y0) / (y1 - y0)) * (H - PAD.top - PAD.bottom);

    function path({ points, config }: Curve): string {
        if (!config || points.length === 0) return "";
        // Only across the calibrated range: beyond it the line would be a guess. The
        // points themselves are sampled too, so piecewise corners land exactly.
        const raws = points.map((p) => p.raw);
        const lo = Math.min(...raws);
        const hi = Math.max(...raws);
        const xs = [...raws, ...Array.from({ length: SAMPLES + 1 }, (_, i) => lo + ((hi - lo) * i) / SAMPLES)];
        return xs
            .sort((a, b) => a - b)
            .map((v) => [v, applyTransform(config, v)] as const)
            .filter((p): p is readonly [number, number] => p[1] !== null && Number.isFinite(p[1]))
            .map(([a, b], i) => `${i ? "L" : "M"}${x(a).toFixed(1)} ${y(b).toFixed(1)}`)
            .join("");
    }

    return (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className="w-full overflow-hidden">
            {ticks(y0, y1, 5).map((t) => (
                <g key={`y${t}`}>
                    <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke="var(--border)" />
                    <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end" className="tabular fill-muted-foreground text-[11px]">
                        {t}
                    </text>
                </g>
            ))}
            {ticks(x0, x1, 6).map((t) => (
                <text key={`x${t}`} x={x(t)} y={H - PAD.bottom + 15} textAnchor="middle" className="tabular fill-muted-foreground text-[11px]">
                    {t}
                </text>
            ))}
            <text x={W - PAD.right} y={H - 5} textAnchor="end" className="fill-muted-foreground text-[11px]">
                Leitura bruta (V)
            </text>
            <text x={PAD.left - 6} y={12} textAnchor="end" className="fill-muted-foreground text-[11px]">
                {unit}
            </text>

            {previous.map((c) => {
                const on = c.id === highlighted;
                return (
                    <path
                        key={c.id}
                        d={path(c)}
                        fill="none"
                        stroke={on ? "var(--foreground)" : "var(--muted-foreground)"}
                        strokeOpacity={on ? 1 : 0.35}
                        strokeWidth={on ? 2 : 1.25}
                    />
                );
            })}
            {main && (
                <>
                    <path d={path(main)} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" />
                    {main.points.map((p, i) => (
                        <circle key={i} cx={x(p.raw)} cy={y(p.reference)} r={4} fill="var(--surface)" stroke={color} strokeWidth={2} />
                    ))}
                </>
            )}
        </svg>
    );
}
