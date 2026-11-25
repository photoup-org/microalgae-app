"use client";

import { useState } from "react";
import Link from "next/link";
import { useMqttStore } from "@/hooks/useMqttStore";
import { REACTOR_SCHEMA, presentMetric, type SchemaItem } from "@/lib/reactor-schema";
import type { SensorReading } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { ReactorChart } from "@/components/ReactorChart";
import { ExperimentElapsed } from "@/components/ExperimentElapsed";
import { ExperimentQuickControls } from "@/components/ExperimentQuickControls";
import { ExperimentControls } from "@/components/ExperimentControls";

type Limit = { min?: number; max?: number };

export interface RunBandReactor {
    id: string;
    name: string | null;
    serialNumber: string;
    sensors: string[];
    calibrated: string[];
    /** Alert limits set when the run was created, per channel, in wire units. */
    limits: Record<string, Limit>;
    /** Recorded series since the run began - the chart's starting point. */
    telemetry: SensorReading[];
}

export interface RunBandProps {
    run: {
        id: string;
        projectId: string;
        projectName: string;
        name: string;
        status: "RUNNING" | "PAUSED";
        accumulatedSeconds: number;
        lastRunAt: string | null;
        startDate: string;
        dbInterval: number;
        openAlerts: number;
    };
    reactors: RunBandReactor[];
}

/**
 * One active experiment across the full dashboard width: who it is, how long it
 * has run, and - the part a reactor panel cannot show - where each reading sits
 * against the limits this run was given, beside the run's own recorded trend.
 */
export function RunBand({ run, reactors }: RunBandProps) {
    const [serial, setSerial] = useState(reactors[0]?.serialNumber ?? "");
    const charted = reactors.find((r) => r.serialNumber === serial) ?? reactors[0];
    const running = run.status === "RUNNING";
    const href = `/projects/${run.projectId}/experiments/${run.id}`;

    return (
        <Card className="gap-0 overflow-hidden p-0" aria-label={`Experiência ${run.name}`}>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-border bg-brand/5 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                        <span
                            className={cn("size-2 rounded-full", running ? "bg-brand" : "bg-warning")}
                            aria-hidden
                        />
                        {running ? "Experiência a decorrer" : "Experiência em pausa"}
                    </p>
                    <p className="mt-0.5 min-w-0 truncate">
                        <Link href={href} className="font-heading text-lg font-semibold hover:underline">
                            {run.name}
                        </Link>
                        <span className="text-sm text-muted-foreground"> em {run.projectName}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                        Início {new Date(run.startDate).toLocaleDateString("pt-PT")}, grava a cada {run.dbInterval} s
                        {run.openAlerts > 0 && (
                            <>
                                ,{" "}
                                <Link href="/incidents" className="font-medium text-danger hover:underline">
                                    {run.openAlerts} alerta{run.openAlerts === 1 ? "" : "s"} por tratar
                                </Link>
                            </>
                        )}
                    </p>
                </div>

                <div className="text-right">
                    <p className="gauge-label text-muted-foreground">Tempo decorrido</p>
                    <p className="tabular text-2xl leading-tight font-semibold">
                        <ExperimentElapsed accumulatedSeconds={run.accumulatedSeconds} lastRunAt={run.lastRunAt} />
                    </p>
                </div>

                <div className="flex items-center gap-2">
                    {running ? (
                        <ExperimentQuickControls experimentId={run.id} name={run.name} />
                    ) : (
                        <ExperimentControls experimentId={run.id} status="PAUSED" />
                    )}
                </div>
            </div>

            <div className="grid gap-x-6 gap-y-5 p-4 sm:p-5 xl:grid-cols-12">
                <div className="space-y-5 xl:col-span-5">
                    {reactors.map((reactor) => (
                        <LimitRails key={reactor.id} reactor={reactor} live={running} />
                    ))}
                </div>

                {charted && (
                    <div className="min-w-0 xl:col-span-7">
                        <ReactorChart
                            key={charted.serialNumber}
                            serialNumber={charted.serialNumber}
                            telemetry={charted.telemetry}
                            enabledMetrics={charted.sensors}
                            calibrated={charted.calibrated}
                            live={running}
                            experimentId={run.id}
                            dbInterval={run.dbInterval}
                            heading={
                                <div className="mr-auto flex items-center gap-2">
                                    <h3 className="font-heading text-sm font-medium">Desde o início</h3>
                                    {reactors.length > 1 && (
                                        <select
                                            value={charted.serialNumber}
                                            onChange={(e) => setSerial(e.target.value)}
                                            aria-label="Reator no gráfico"
                                            className="rounded-md border border-input bg-surface px-2 py-1 text-sm"
                                        >
                                            {reactors.map((r) => (
                                                <option key={r.serialNumber} value={r.serialNumber}>
                                                    {r.name ?? r.serialNumber}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                </div>
                            }
                        />
                    </div>
                )}
            </div>
        </Card>
    );
}

/** Each channel of one reactor as a rail: the instrument's range, this run's limit window, and the reading. */
function LimitRails({ reactor, live }: { reactor: RunBandReactor; live: boolean }) {
    const liveValues = useMqttStore((s) => s.liveValues[reactor.serialNumber]);
    const metrics = REACTOR_SCHEMA.filter((m) => reactor.sensors.length === 0 || reactor.sensors.includes(m.key));

    const lastSaved: Record<string, number> = {};
    for (const reading of reactor.telemetry) lastSaved[reading.metricType] = reading.value;

    return (
        <div>
            <p className="mb-2 flex items-baseline gap-2">
                <Link href={`/devices/${reactor.id}`} className="text-sm font-semibold hover:underline">
                    {reactor.name ?? reactor.serialNumber}
                </Link>
                <span className="tabular text-xs text-muted-foreground">{reactor.serialNumber}</span>
            </p>
            <ul className="space-y-2.5">
                {metrics.map((metric) => {
                    const raw = (live ? liveValues?.[metric.key] : undefined) ?? lastSaved[metric.key] ?? null;
                    const numeric = raw === null ? null : Number(raw);
                    return (
                        <Rail
                            key={metric.key}
                            metric={metric}
                            calibrated={reactor.calibrated}
                            value={numeric === null || Number.isNaN(numeric) ? null : numeric}
                            limit={reactor.limits[metric.key]}
                        />
                    );
                })}
            </ul>
        </div>
    );
}

function Rail({ metric, calibrated, value, limit }: { metric: SchemaItem; calibrated: string[]; value: number | null; limit?: Limit }) {
    const shown = presentMetric(metric, calibrated);
    // Limits are typed in calibrated wire units; on an uncalibrated channel they
    // compare against nothing the rail can show, so they are left off.
    const lo = !shown.uncalibrated && limit?.min !== undefined ? limit.min * shown.factor : undefined;
    const hi = !shown.uncalibrated && limit?.max !== undefined ? limit.max * shown.factor : undefined;
    const v = value === null ? null : value * shown.factor;
    const span = shown.max - shown.min || 1;
    const at = (x: number) => `${Math.min(100, Math.max(0, ((x - shown.min) / span) * 100))}%`;
    const outside = v !== null && ((lo !== undefined && v < lo) || (hi !== undefined && v > hi));
    const hasLimit = lo !== undefined || hi !== undefined;
    const fmt = (x: number) => x.toFixed(2);

    return (
        <li className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-3">
            <span className="truncate text-xs text-muted-foreground">
                {metric.label}
                {shown.unit && ` (${shown.unit})`}
            </span>
            <span className="relative h-2 rounded-full bg-surface-muted" aria-hidden>
                {hasLimit && (
                    <span
                        className="absolute inset-y-0 rounded-full"
                        style={{
                            left: at(lo ?? shown.min),
                            right: `calc(100% - ${at(hi ?? shown.max)})`,
                            backgroundColor: `color-mix(in oklab, ${metric.color} 28%, transparent)`,
                        }}
                    />
                )}
                {v !== null && (
                    <span
                        className={cn("absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface", outside && "bg-danger")}
                        style={{ left: at(v), backgroundColor: outside ? undefined : metric.color }}
                    />
                )}
            </span>
            <span className="text-right">
                <span className={cn("tabular block text-sm font-semibold", outside && "text-danger")} style={outside ? undefined : { color: metric.color }}>
                    {v === null ? "—" : fmt(v)}
                </span>
                <span className="tabular block text-[11px] leading-tight text-muted-foreground">
                    {shown.uncalibrated
                        ? "não calibrado"
                        : hasLimit
                          ? `${lo !== undefined ? fmt(lo) : "…"} a ${hi !== undefined ? fmt(hi) : "…"}`
                          : "sem limites"}
                </span>
            </span>
        </li>
    );
}
