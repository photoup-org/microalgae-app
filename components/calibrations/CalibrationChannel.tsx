"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleCheck, MoreVertical, Pencil, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import { activateCalibrationAction, deleteCalibrationAction, type CalibrationEditResult } from "@/actions/calibration";
import { CalibrationCurve } from "@/components/calibrations/CalibrationCurve";
import { CalibrationEditDialog } from "@/components/calibrations/CalibrationEditDialog";
import { CalibrationLauncher } from "@/components/CalibrationLauncher";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { REACTOR_CALIBRATION } from "@/lib/calibration-config";
import { MODEL_LABELS } from "@/lib/calibration-models";
import type { CalibrationPoint, Transform } from "@/lib/calibration-transform";
import { SCHEMA_BY_KEY } from "@/lib/reactor-schema";
import { cn } from "@/lib/utils";

export interface CalibrationItem {
    id: string;
    calibratedAt: string;
    validUntil: string | null;
    expired: boolean;
    performedBy: string;
    notes: string;
    points: CalibrationPoint[];
    config: Transform | null;
    /** The one the device is converting readings with. */
    active: boolean;
}

/** Lines drawn behind the active one; more than this is a smudge. */
const MAX_PREVIOUS = 8;

const LOCKED = "Bloqueado enquanto decorre uma experiência neste reator.";

/** Fixed zone: the server renders in UTC and would disagree with the browser near midnight. */
export function formatDate(iso: string) {
    return new Date(iso).toLocaleDateString("pt-PT", { timeZone: "Europe/Lisbon" });
}

/** Shared by every edit: saved locally but not at the edge is worth a warning, not an error. */
export function notifySaved(result: Extract<CalibrationEditResult, { success: true }>, message: string) {
    if (result.data?.pushed === false) {
        toast.warning(
            `${message} O servidor local não respondeu, por isso as leituras em direto só mudam quando iniciar uma experiência.`
        );
    } else {
        toast.success(message);
    }
}

function describe(item: CalibrationItem, unit: string) {
    const refs = item.points.map((p) => p.reference);
    if (refs.length === 0) return "Pontos não guardados";
    const range = `${refs.length} pontos, ${unit} ${Math.min(...refs)} a ${Math.max(...refs)}`;
    if (item.config && "model" in item.config) {
        return `${range}. ${MODEL_LABELS[item.config.kind]}, R² ${item.config.r2.toFixed(4)}`;
    }
    return range;
}

/** One sensor of one reactor: the curve in use, and every calibration saved for it. */
export function CalibrationChannel({
    deviceId,
    serialNumber,
    metric,
    items,
    running,
}: {
    deviceId: string;
    serialNumber: string;
    metric: string;
    items: CalibrationItem[];
    /** A RUNNING experiment is using the active calibration, so only its dates and notes may change. */
    running: boolean;
}) {
    const router = useRouter();
    const [highlighted, setHighlighted] = useState<string | null>(null);
    const [editing, setEditing] = useState<CalibrationItem | null>(null);
    const [confirm, setConfirm] = useState<{ kind: "activate" | "delete"; item: CalibrationItem } | null>(null);
    const [pending, startTransition] = useTransition();

    const { label, color } = SCHEMA_BY_KEY[metric];
    const { unit } = REACTOR_CALIBRATION[metric];
    const active = items.find((i) => i.active) ?? null;
    const previous = items.filter((i) => !i.active).slice(0, MAX_PREVIOUS);
    // Same rule as deleteCalibrationAction, so the dialog promises what will happen.
    const successor = items.find((i) => !i.active && i.config);

    function run() {
        if (!confirm) return;
        const { kind, item } = confirm;
        startTransition(async () => {
            const result = await (kind === "delete" ? deleteCalibrationAction(item.id) : activateCalibrationAction(item.id));
            if (!result.success) {
                toast.error(result.error);
                return;
            }
            notifySaved(result, kind === "delete" ? "Calibração eliminada." : "Calibração reposta.");
            setConfirm(null);
            router.refresh();
        });
    }

    const deleteDescription = !confirm?.item.active
        ? "Não está em uso, por isso as leituras não mudam."
        : successor
          ? `Está em uso. O sensor passa a usar a calibração de ${formatDate(successor.calibratedAt)}.`
          : "É a única calibração deste sensor. As leituras passam a aparecer em volts até voltar a calibrar.";

    return (
        <div className="rounded-lg border border-border bg-surface">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4">
                <h3 className="flex items-center gap-2 font-medium">
                    <span className="size-2.5 rounded-full" style={{ backgroundColor: color }} aria-hidden />
                    {label}
                </h3>
                {!active || active.expired ? (
                    <Badge className="bg-danger/10 text-danger">
                        <TriangleAlert className="size-3" aria-hidden />
                        {active ? "Expirada" : "Por calibrar"}
                    </Badge>
                ) : (
                    <Badge className="bg-success/10 text-success">
                        <CircleCheck className="size-3" aria-hidden />
                        Válida
                    </Badge>
                )}
                <CalibrationLauncher
                    deviceId={deviceId}
                    serialNumber={serialNumber}
                    metric={metric}
                    lockedReason={running ? LOCKED : undefined}
                    className={cn(buttonVariants({ variant: "outline", size: "sm" }), "ml-auto aria-disabled:opacity-50")}
                >
                    Nova calibração
                </CalibrationLauncher>
            </div>

            {items.length === 0 ? (
                <p className="px-4 py-6 text-sm text-muted-foreground">
                    Este sensor ainda não foi calibrado, por isso as leituras aparecem em volts.
                </p>
            ) : (
                <div className="grid gap-x-6 gap-y-2 p-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                    <div className="mx-auto w-full max-w-md">
                        <CalibrationCurve
                            main={active}
                            previous={previous}
                            highlighted={highlighted}
                            color={color}
                            unit={unit}
                            label={`Curva de calibração de ${label}: ${active ? describe(active, unit) : "nenhuma em uso"}`}
                        />
                        {previous.length > 0 && (
                            <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                                {active && (
                                    <span className="flex items-center gap-1.5">
                                        <span className="h-0.5 w-4" style={{ backgroundColor: color }} aria-hidden />
                                        Em uso
                                    </span>
                                )}
                                <span className="flex items-center gap-1.5">
                                    <span className="h-px w-4 bg-muted-foreground/60" aria-hidden />
                                    Outras
                                </span>
                            </p>
                        )}
                    </div>

                    <ul className="divide-y divide-border">
                        {items.map((item) => {
                            const name = `calibração de ${formatDate(item.calibratedAt)}`;
                            const locked = running && item.active;
                            return (
                                <li
                                    key={item.id}
                                    className="flex items-start gap-3 py-3"
                                    onMouseEnter={() => setHighlighted(item.id)}
                                    onMouseLeave={() => setHighlighted(null)}
                                    onFocus={() => setHighlighted(item.id)}
                                    onBlur={() => setHighlighted(null)}
                                >
                                    <div className="min-w-0 flex-1 text-sm">
                                        <p className="flex flex-wrap items-center gap-x-2">
                                            <span className="tabular font-medium">{formatDate(item.calibratedAt)}</span>
                                            <span className="text-muted-foreground">por {item.performedBy}</span>
                                            {item.active && <Badge variant="outline">Em uso</Badge>}
                                        </p>
                                        <p className="mt-0.5 text-muted-foreground">{describe(item, unit)}</p>
                                        <p className={cn("mt-0.5", item.active && item.expired ? "text-danger" : "text-muted-foreground")}>
                                            {item.validUntil
                                                ? `${item.expired ? "Expirou a" : "Válida até"} ${formatDate(item.validUntil)}`
                                                : "Sem validade definida"}
                                        </p>
                                        {item.notes && (
                                            <p className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">{item.notes}</p>
                                        )}
                                    </div>
                                    <Button variant="ghost" size="sm" onClick={() => setEditing(item)} aria-label={`Editar ${name}`}>
                                        <Pencil className="size-4" aria-hidden />
                                        Editar
                                    </Button>
                                    <DropdownMenu>
                                        <DropdownMenuTrigger asChild>
                                            <Button variant="ghost" size="icon-sm" aria-label={`Mais opções da ${name}`}>
                                                <MoreVertical className="size-4" aria-hidden />
                                            </Button>
                                        </DropdownMenuTrigger>
                                        <DropdownMenuContent align="end" className="min-w-52">
                                            {!item.active && (
                                                <DropdownMenuItem
                                                    className="whitespace-nowrap"
                                                    disabled={running || !item.config}
                                                    title={running ? LOCKED : undefined}
                                                    onClick={() => setConfirm({ kind: "activate", item })}
                                                >
                                                    <RotateCcw className="size-4" />
                                                    Voltar a usar esta
                                                </DropdownMenuItem>
                                            )}
                                            <DropdownMenuItem
                                                variant="destructive"
                                                disabled={locked}
                                                title={locked ? LOCKED : undefined}
                                                onClick={() => setConfirm({ kind: "delete", item })}
                                            >
                                                <Trash2 className="size-4" />
                                                Eliminar
                                            </DropdownMenuItem>
                                        </DropdownMenuContent>
                                    </DropdownMenu>
                                </li>
                            );
                        })}
                    </ul>
                </div>
            )}

            {editing && (
                <CalibrationEditDialog
                    key={editing.id}
                    item={editing}
                    metric={metric}
                    pointsLocked={running && editing.active}
                    onClose={() => setEditing(null)}
                />
            )}
            <ConfirmDialog
                open={confirm !== null}
                onOpenChange={(open) => !open && setConfirm(null)}
                title={
                    confirm?.kind === "delete"
                        ? `Eliminar a calibração de ${formatDate(confirm.item.calibratedAt)}?`
                        : `Voltar a usar a calibração de ${confirm ? formatDate(confirm.item.calibratedAt) : ""}?`
                }
                description={
                    confirm?.kind === "delete"
                        ? deleteDescription
                        : `As próximas leituras de ${label} passam a usar esta curva.${confirm?.item.expired ? " A validade desta calibração já expirou." : ""}`
                }
                confirmLabel={confirm?.kind === "delete" ? "Eliminar" : "Usar esta calibração"}
                destructive={confirm?.kind === "delete"}
                pending={pending}
                onConfirm={run}
            />
        </div>
    );
}
