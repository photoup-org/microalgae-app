"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";
import { updateCalibrationAction } from "@/actions/calibration";
import { CalibrationCurve } from "@/components/calibrations/CalibrationCurve";
import { notifySaved, type CalibrationItem } from "@/components/calibrations/CalibrationChannel";
import { useDiscardGuard } from "@/hooks/useDiscardGuard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { REACTOR_CALIBRATION } from "@/lib/calibration-config";
import { MODEL_LABELS } from "@/lib/calibration-models";
import { applyTransform, buildTransform, type CalibrationPoint } from "@/lib/calibration-transform";
import { SCHEMA_BY_KEY } from "@/lib/reactor-schema";

interface DraftPoint {
    key: number;
    raw: string;
    reference: string;
    /** The stored point. Its raw value has more digits than the field shows. */
    saved?: CalibrationPoint;
}

const showRaw = (raw: number) => String(Number(raw.toFixed(4)));

/** Null while a field is empty. An untouched reading keeps its full stored precision. */
function parse(draft: DraftPoint): CalibrationPoint | null {
    if (draft.raw.trim() === "" || draft.reference.trim() === "") return null;
    const raw = draft.saved && draft.raw === showRaw(draft.saved.raw) ? draft.saved.raw : Number(draft.raw);
    const reference = Number(draft.reference);
    return Number.isFinite(raw) && Number.isFinite(reference) ? { raw, reference } : null;
}

/** An ISO instant as the local calendar day a date field expects. */
function toDay(iso: string | null) {
    if (!iso) return "";
    const d = new Date(iso);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Back to an instant, keeping the original time of day so same-day calibrations stay in order. */
function fromDay(day: string, original: string | null) {
    if (original && day === toDay(original)) return original;
    const [y, m, d] = day.split("-").map(Number);
    const time = original ? new Date(original) : new Date(0, 0, 1, 12);
    return new Date(y, m - 1, d, time.getHours(), time.getMinutes(), time.getSeconds()).toISOString();
}

export function CalibrationEditDialog({
    item,
    metric,
    pointsLocked,
    onClose,
}: {
    item: CalibrationItem;
    metric: string;
    /** In use by a running experiment: dates and notes can change, the curve cannot. */
    pointsLocked: boolean;
    onClose: () => void;
}) {
    const router = useRouter();
    const [pending, startTransition] = useTransition();
    const { label, color } = SCHEMA_BY_KEY[metric];
    const { unit, minPoints, maxPoints, fit } = REACTOR_CALIBRATION[metric];

    const [drafts, setDrafts] = useState<DraftPoint[]>(() =>
        item.points.map((p, key) => ({ key, raw: showRaw(p.raw), reference: String(p.reference), saved: p }))
    );
    const [nextKey, setNextKey] = useState(item.points.length);
    const [calibratedOn, setCalibratedOn] = useState(() => toDay(item.calibratedAt));
    const [validOn, setValidOn] = useState(() => toDay(item.validUntil));
    const [notes, setNotes] = useState(item.notes);

    const parsed = drafts.map(parse);
    const points = parsed.filter((p): p is CalibrationPoint => p !== null);
    const complete = points.length === drafts.length;
    const pointsChanged =
        drafts.length !== item.points.length ||
        parsed.some((p, i) => p?.raw !== item.points[i].raw || p?.reference !== item.points[i].reference);
    const dirty =
        pointsChanged ||
        calibratedOn !== toDay(item.calibratedAt) ||
        validOn !== toDay(item.validUntil) ||
        notes !== item.notes;

    // Unchanged points show the curve as stored, which an older version may have fitted differently.
    const built = pointsChanged ? buildTransform(metric, points) : null;
    const config = built ? (built.ok ? built.config : null) : item.config;
    const problem = !pointsChanged
        ? null
        : !complete
          ? "Preencha os dois valores de cada ponto."
          : points.length < minPoints
            ? `São precisos pelo menos ${minPoints} pontos.`
            : built && !built.ok
              ? built.error
              : null;

    const guard = useDiscardGuard({ dirty, setOpen: (open) => !open && onClose() });

    function change(key: number, field: "raw" | "reference", value: string) {
        setDrafts((cur) => cur.map((d) => (d.key === key ? { ...d, [field]: value } : d)));
    }

    function save() {
        startTransition(async () => {
            const result = await updateCalibrationAction(item.id, {
                ...(pointsChanged && { points }),
                calibratedAt: fromDay(calibratedOn, item.calibratedAt),
                validUntil: validOn ? fromDay(validOn, item.validUntil) : null,
                notes,
            });
            if (!result.success) {
                toast.error(result.error);
                return;
            }
            notifySaved(result, "Alterações guardadas.");
            onClose();
            router.refresh();
        });
    }

    return (
        <Dialog open onOpenChange={guard.onOpenChange}>
            <DialogContent
                onInteractOutside={guard.onInteractOutside}
                aria-describedby={undefined}
                className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl"
            >
                <DialogHeader>
                    <DialogTitle>Editar calibração de {label}</DialogTitle>
                </DialogHeader>

                <div className="grid gap-6 md:grid-cols-2">
                    <div>
                        <CalibrationCurve
                            main={{ points, config }}
                            color={color}
                            unit={unit}
                            label={`Pré-visualização da curva com ${points.length} pontos`}
                        />
                        <p className="mt-2 text-sm" aria-live="polite">
                            {problem ? (
                                <span className="text-danger">{problem}</span>
                            ) : config && "model" in config ? (
                                <>
                                    {MODEL_LABELS[config.kind]}, R² <span className="tabular">{config.r2.toFixed(4)}</span>, erro
                                    médio <span className="tabular">{config.rmse.toFixed(3)}</span> {unit}
                                </>
                            ) : config ? (
                                "Linhas retas entre pontos consecutivos."
                            ) : null}
                        </p>
                    </div>

                    <fieldset disabled={pointsLocked} className="min-w-0">
                        <legend className="mb-2 text-sm font-medium">Pontos</legend>
                        <table className="w-full text-sm">
                            <thead className="text-left text-xs text-muted-foreground">
                                <tr>
                                    <th className="pb-1 font-medium">Leitura bruta (V)</th>
                                    <th className="pb-1 pl-2 font-medium">Referência ({unit})</th>
                                    {/* Piecewise lines pass through every point, so only a fit has an error. */}
                                    {fit === "auto" && <th className="pb-1 pl-2 text-right font-medium">Erro</th>}
                                    <th className="w-px" />
                                </tr>
                            </thead>
                            <tbody>
                                {drafts.map((draft, i) => {
                                    const point = parsed[i];
                                    const value = point && config ? applyTransform(config, point.raw) : null;
                                    return (
                                        <tr key={draft.key}>
                                            <td className="py-1">
                                                <Input
                                                    type="number"
                                                    step="any"
                                                    className="tabular"
                                                    aria-label={`Leitura bruta do ponto ${i + 1}`}
                                                    value={draft.raw}
                                                    onChange={(e) => change(draft.key, "raw", e.target.value)}
                                                />
                                            </td>
                                            <td className="py-1 pl-2">
                                                <Input
                                                    type="number"
                                                    step="any"
                                                    className="tabular"
                                                    aria-label={`Referência do ponto ${i + 1}`}
                                                    value={draft.reference}
                                                    onChange={(e) => change(draft.key, "reference", e.target.value)}
                                                />
                                            </td>
                                            {fit === "auto" && (
                                                <td className="tabular pl-2 text-right text-xs text-muted-foreground">
                                                    {point && value !== null ? (value - point.reference).toFixed(3) : "–"}
                                                </td>
                                            )}
                                            <td className="pl-1">
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon-sm"
                                                    aria-label={`Remover ponto ${i + 1}`}
                                                    onClick={() => setDrafts((cur) => cur.filter((d) => d.key !== draft.key))}
                                                >
                                                    <X className="size-4" aria-hidden />
                                                </Button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="mt-1"
                            disabled={drafts.length >= maxPoints}
                            onClick={() => {
                                setDrafts((cur) => [...cur, { key: nextKey, raw: "", reference: "" }]);
                                setNextKey(nextKey + 1);
                            }}
                        >
                            <Plus className="size-4" aria-hidden />
                            Adicionar ponto
                        </Button>
                        {pointsLocked && (
                            <p className="mt-2 text-xs text-muted-foreground">
                                Os pontos estão bloqueados porque uma experiência a decorrer usa esta calibração. Pode
                                alterar as datas e as notas.
                            </p>
                        )}
                    </fieldset>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                        <Label htmlFor="calibrated-on">Data da calibração</Label>
                        <Input id="calibrated-on" type="date" value={calibratedOn} onChange={(e) => setCalibratedOn(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="valid-on">Válida até (opcional)</Label>
                        <Input id="valid-on" type="date" value={validOn} onChange={(e) => setValidOn(e.target.value)} />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor="calibration-notes">Notas (opcional)</Label>
                        <Textarea id="calibration-notes" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
                    </div>
                </div>

                {pointsChanged && item.active && (
                    <p className="text-sm text-muted-foreground">
                        Esta calibração está em uso: as próximas leituras passam a usar a nova curva.
                    </p>
                )}

                <DialogFooter>
                    <Button variant="ghost" onClick={() => guard.onOpenChange(false)} disabled={pending}>
                        Cancelar
                    </Button>
                    <Button onClick={save} disabled={pending || !dirty || problem !== null || !calibratedOn}>
                        {pending ? "A guardar…" : "Guardar alterações"}
                    </Button>
                </DialogFooter>
            </DialogContent>
            {guard.confirm}
        </Dialog>
    );
}
