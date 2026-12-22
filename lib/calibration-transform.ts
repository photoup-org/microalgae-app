import { REACTOR_CALIBRATION } from "@/lib/calibration-config";
import { buildModelCalibration, evaluate, type ModelCalibration } from "@/lib/calibration-models";

export interface CalibrationPoint {
    /** Uncalibrated reading, taken from the /raw topic. */
    raw: number;
    /** Known value of the standard the probe is sitting in. */
    reference: number;
}

export interface Segment {
    m: number;
    b: number;
    rawBoundary: number | null;
    operator: ">" | "<";
}

export type Transform = { m: number; b: number } | { segments: Segment[] } | ModelCalibration;

type TransformResult = { ok: true; config: Transform } | { ok: false; error: string };

/**
 * Turns captured points into the transform the edge worker applies.
 *
 * Shape must match what device_buffer.add_reading expects: either a flat {m, b}
 * or an ordered list of piecewise segments with a rawBoundary and comparison
 * operator. Ported from app-gui's calibrateDeviceAction, because the edge side is
 * shared.
 */
function buildSegments(points: CalibrationPoint[]): TransformResult {
    if (points.length === 1) {
        // Single point can only correct offset; slope is assumed correct.
        return { ok: true, config: { m: 1, b: points[0].reference - points[0].raw } };
    }

    if (points.length < 2) return { ok: false, error: "Pontos de calibração insuficientes." };

    const sorted = [...points].sort((a, b) => a.reference - b.reference);
    const segments: Segment[] = [];
    const direction = Math.sign(sorted[1].raw - sorted[0].raw);

    for (let i = 0; i < sorted.length - 1; i++) {
        const p1 = sorted[i];
        const p2 = sorted[i + 1];
        const deltaRaw = p2.raw - p1.raw;

        if (deltaRaw === 0) {
            return {
                ok: false,
                error: "Dois pontos têm a mesma leitura bruta. Verifique se a sonda estabilizou entre capturas.",
            };
        }
        // A zero slope would map every reading to one value, and a change of
        // direction would give one reading two values. The edge accepts both silently.
        if (p1.reference === p2.reference) {
            return { ok: false, error: `Dois pontos têm o mesmo valor de referência (${p1.reference}).` };
        }
        if (Math.sign(deltaRaw) !== direction) {
            return {
                ok: false,
                error: "As leituras brutas têm de subir ou descer sempre no mesmo sentido. Verifique se trocou dois pontos.",
            };
        }

        const m = (p2.reference - p1.reference) / deltaRaw;
        segments.push({
            m,
            b: p1.reference - m * p1.raw,
            // The last segment is open-ended so readings beyond it still map.
            rawBoundary: i === sorted.length - 2 ? null : p2.raw,
            operator: p1.raw > p2.raw ? ">" : "<",
        });
    }

    return { ok: true, config: { segments } };
}

/** The one place points become a transform: used to save, and to preview an edit. */
export function buildTransform(metric: string, points: CalibrationPoint[]): TransformResult {
    if (REACTOR_CALIBRATION[metric]?.fit !== "auto") return buildSegments(points);
    const fitted = buildModelCalibration(points);
    return fitted.ok ? { ok: true, config: fitted.config } : fitted;
}

/** Mirrors device_buffer.apply_calibration on the edge, so a drawn curve is the applied one. */
export function applyTransform(config: Transform, raw: number): number | null {
    if ("model" in config) return evaluate(config, raw);
    if (!("segments" in config)) return config.m * raw + config.b;
    for (const s of config.segments) {
        if (s.rawBoundary === null || (s.operator === ">" ? raw > s.rawBoundary : raw < s.rawBoundary)) {
            return s.m * raw + s.b;
        }
    }
    return null;
}

/** JSON text with sorted keys: jsonb does not keep key order, so plain stringify cannot compare. */
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value && typeof value === "object") {
        return `{${Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
            .join(",")}}`;
    }
    return JSON.stringify(value) ?? "null";
}

/**
 * Which record of ONE channel the device is using, given that channel's records
 * newest first and its entry in Device.calibrationConfig.
 *
 * Derived rather than stored: the device's config is what the edge applies, so
 * matching against it cannot disagree with reality the way a flag could. It is not
 * simply the newest record, because an older one can be made active again. The
 * fallback covers records written before newConfig was kept.
 */
export function findActiveRecord<T extends { newConfig: unknown }>(records: T[], applied: unknown): T | null {
    if (!applied) return null;
    const target = canonical(applied);
    return records.find((r) => r.newConfig && canonical(r.newConfig) === target) ?? records[0] ?? null;
}
