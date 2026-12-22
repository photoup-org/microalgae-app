"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ExperimentStatus, LogCategory, Prisma } from "@prisma/client";
import { prisma } from "@/lib/core/prisma";
import { publishMQTTMessage } from "@/lib/core/mqtt";
import { requireUser } from "@/lib/core/auth/user";
import { SCHEMA_BY_KEY } from "@/lib/reactor-schema";
import { REACTOR_CALIBRATION } from "@/lib/calibration-config";
import { buildTransform, findActiveRecord, type CalibrationPoint } from "@/lib/calibration-transform";
import { recordAudit } from "@/lib/services/audit";
import type { ActionResult } from "@/lib/action-result";

/** Days a calibration is considered valid, per metric. */
const VALIDITY_DAYS: Record<string, number> = { ph: 30, turbidity: 90 };

/**
 * Applies a calibration to one metric of one device.
 *
 * Note the calibration is layered on top of the driver's Nernst temperature
 * compensation, which already ran at the edge. That ordering is what makes points
 * captured at one temperature valid at another.
 */
export async function calibrateDeviceAction(
    deviceId: string,
    metric: string,
    points: CalibrationPoint[]
): Promise<ActionResult> {
    let user;
    try {
        user = await requireUser();
    } catch {
        return { success: false, error: "Não autenticado." };
    }

    if (!SCHEMA_BY_KEY[metric]) {
        return { success: false, error: `Métrica desconhecida: ${metric}.` };
    }
    if (!Array.isArray(points) || points.length > 100) {
        return { success: false, error: "Número de pontos inválido (máximo 100)." };
    }
    if (!points.every((p) => Number.isFinite(p.raw) && Number.isFinite(p.reference))) {
        return { success: false, error: "Pontos de calibração inválidos." };
    }

    const device = await prisma.device.findFirst({
        where: { id: deviceId, departmentId: process.env.DEPARTMENT_ID },
        include: { projects: { select: { id: true } } },
    });
    if (!device) return { success: false, error: "Dispositivo não encontrado." };

    // Fitted again here rather than trusted from the browser's preview.
    const transform = buildTransform(metric, points);
    if (!transform.ok) return { success: false, error: transform.error };

    const oldConfig = (device.calibrationConfig ?? {}) as Record<string, unknown>;
    const newConfig = { ...oldConfig, [metric]: transform.config };

    const now = new Date();
    const validUntil = new Date(now);
    validUntil.setDate(now.getDate() + (VALIDITY_DAYS[metric] ?? 30));

    await prisma.device.update({
        where: { id: device.id },
        data: {
            calibrationConfig: newConfig as Prisma.InputJsonObject,
            lastCalibrated: now,
            calibrationDueDate: validUntil,
        },
    });

    await prisma.calibrationRecord.create({
        data: {
            deviceId: device.id,
            userId: user.id,
            timestamp: now,
            calibratedAt: now,
            validUntil,
            metric,
            performedBy: user.name || user.email,
            pointsApplied: points as unknown as Prisma.InputJsonArray,
            oldConfig: (oldConfig[metric] ?? Prisma.JsonNull) as Prisma.InputJsonValue,
            newConfig: transform.config as unknown as Prisma.InputJsonObject,
        },
    });

    try {
        // Addressed by serialNumber to match the db_id the worker derives from
        // deviceMap; see startContinuousRun. The worker keys device_configs by that
        // same id, so a mismatch here silently no-ops the calibration at the edge.
        await publishMQTTMessage(`cmd/devices/${device.serialNumber}/config`, {
            calibrationConfig: newConfig,
        });
    } catch (error) {
        console.error(`[calibrate] Saved but not pushed to the edge for ${device.id}:`, error);
        return {
            success: false,
            error: "Calibração guardada, mas o servidor local não foi contactado. Use Re-sincronizar.",
        };
    }

    revalidatePath("/calibrations");
    revalidatePath(`/devices/${device.id}`);
    // A reactor can sit in several projects now, so every one of them shows stale data.
    for (const project of device.projects) revalidatePath(`/projects/${project.id}`);
    return { success: true };
}

/*
 * Editing saved calibrations (the /calibrations page).
 *
 * InfluxDB stores readings already converted, so none of these change data that
 * was recorded before - only how readings are converted from now on.
 */

const LOCKED =
    "Esta calibração está em uso numa experiência a decorrer. Pause ou termine a experiência antes de a alterar.";

/** `pushed` is false when the change was saved but the local server could not be told. */
export type CalibrationEditResult = ActionResult<{ pushed: boolean }>;

/** Loads a record with everything needed to know whether the device is using it. */
async function loadRecord(recordId: string) {
    const record = await prisma.calibrationRecord.findFirst({
        where: { id: recordId, device: { departmentId: process.env.DEPARTMENT_ID } },
        include: {
            device: {
                include: {
                    projects: { select: { id: true } },
                    experiments: { where: { status: ExperimentStatus.RUNNING }, select: { id: true } },
                },
            },
        },
    });
    if (!record?.metric || !REACTOR_CALIBRATION[record.metric]) return null;

    const metric = record.metric;
    const siblings = await prisma.calibrationRecord.findMany({
        where: { deviceId: record.deviceId, metric },
        orderBy: { calibratedAt: "desc" },
    });
    const config = (record.device.calibrationConfig ?? {}) as Record<string, unknown>;
    return {
        record,
        metric,
        device: record.device,
        siblings,
        isActive: findActiveRecord(siblings, config[metric])?.id === record.id,
        running: record.device.experiments.length > 0,
    };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadRecord>>>;

/** Makes `config` the channel's transform on the device and at the edge; null removes it. */
async function applyToDevice(
    { device, metric }: Loaded,
    config: unknown,
    dates: { calibratedAt: Date | null; validUntil: Date | null }
): Promise<boolean> {
    const next = { ...((device.calibrationConfig ?? {}) as Record<string, unknown>) };
    if (config) next[metric] = config;
    else delete next[metric];

    await prisma.device.update({
        where: { id: device.id },
        data: {
            calibrationConfig: next as Prisma.InputJsonObject,
            lastCalibrated: dates.calibratedAt,
            calibrationDueDate: dates.validUntil,
        },
    });

    try {
        // serialNumber, not id: see calibrateDeviceAction.
        await publishMQTTMessage(`cmd/devices/${device.serialNumber}/config`, { calibrationConfig: next });
        return true;
    } catch (error) {
        console.error(`[calibration] Saved but not pushed to the edge for ${device.id}:`, error);
        return false;
    }
}

function revalidateCalibration({ device }: Loaded) {
    revalidatePath("/calibrations");
    revalidatePath("/dashboard");
    revalidatePath(`/devices/${device.id}`);
    for (const project of device.projects) revalidatePath(`/projects/${project.id}`);
}

/** The original values are overwritten, so the audit entry is the only copy of them. */
async function audit(loaded: Loaded, action: string, verb: string, user: { name: string | null; email: string }) {
    const { record, metric, device } = loaded;
    await recordAudit({
        action,
        message: `Calibração de ${SCHEMA_BY_KEY[metric].label} de ${record.calibratedAt.toLocaleDateString("pt-PT", { timeZone: "Europe/Lisbon" })} ${verb} em ${device.name ?? device.serialNumber}`,
        actor: user.name || user.email,
        category: LogCategory.HARDWARE,
        deviceId: device.id,
        metadata: {
            calibrationId: record.id,
            before: {
                points: record.pointsApplied,
                config: record.newConfig,
                calibratedAt: record.calibratedAt.toISOString(),
                validUntil: record.validUntil?.toISOString() ?? null,
                notes: record.notes,
            },
        },
    });
}

const editSchema = z.object({
    /** Omitted when unchanged, so fixing a date never refits an old curve. */
    points: z
        .array(z.object({ raw: z.number().finite(), reference: z.number().finite() }))
        .max(100)
        .optional(),
    calibratedAt: z.iso.datetime().transform((v) => new Date(v)),
    validUntil: z.iso.datetime().transform((v) => new Date(v)).nullable(),
    notes: z.string().trim().max(1000, "As notas não podem passar de 1000 caracteres."),
});

export type CalibrationEdit = z.input<typeof editSchema>;

export async function updateCalibrationAction(recordId: string, input: CalibrationEdit): Promise<CalibrationEditResult> {
    let user;
    try {
        user = await requireUser();
    } catch {
        return { success: false, error: "Não autenticado." };
    }

    const parsed = editSchema.safeParse(input);
    if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
    const { points, calibratedAt, validUntil, notes } = parsed.data;

    if (calibratedAt.getTime() > Date.now()) {
        return { success: false, error: "A data da calibração não pode ser no futuro." };
    }
    if (validUntil && validUntil <= calibratedAt) {
        return { success: false, error: "A validade tem de ser posterior à data da calibração." };
    }

    const loaded = await loadRecord(String(recordId));
    if (!loaded) return { success: false, error: "Calibração não encontrada." };
    const { record, metric, isActive, running } = loaded;

    let config: unknown = record.newConfig;
    if (points) {
        if (isActive && running) return { success: false, error: LOCKED };
        const { minPoints, maxPoints } = REACTOR_CALIBRATION[metric];
        if (points.length < minPoints || points.length > maxPoints) {
            return { success: false, error: `São precisos entre ${minPoints} e ${maxPoints} pontos.` };
        }
        const transform = buildTransform(metric, points);
        if (!transform.ok) return { success: false, error: transform.error };
        config = transform.config;
    }

    await prisma.calibrationRecord.update({
        where: { id: record.id },
        data: {
            calibratedAt,
            validUntil,
            notes: notes || null,
            ...(points && {
                pointsApplied: points as unknown as Prisma.InputJsonArray,
                newConfig: config as Prisma.InputJsonObject,
            }),
        },
    });

    let pushed = true;
    if (isActive && points) {
        pushed = await applyToDevice(loaded, config, { calibratedAt, validUntil });
    } else if (isActive) {
        await prisma.device.update({
            where: { id: record.deviceId },
            data: { lastCalibrated: calibratedAt, calibrationDueDate: validUntil },
        });
    }

    await audit(loaded, "CALIBRATION_EDITED", "editada", user);
    revalidateCalibration(loaded);
    return { success: true, data: { pushed } };
}

/** Makes an older calibration the one in use. Its own date and validity stay as they were. */
export async function activateCalibrationAction(recordId: string): Promise<CalibrationEditResult> {
    let user;
    try {
        user = await requireUser();
    } catch {
        return { success: false, error: "Não autenticado." };
    }

    const loaded = await loadRecord(String(recordId));
    if (!loaded) return { success: false, error: "Calibração não encontrada." };
    const { record, isActive, running } = loaded;
    if (isActive) return { success: true, data: { pushed: true } };
    if (running) return { success: false, error: LOCKED };
    if (!record.newConfig) return { success: false, error: "Esta calibração não tem uma curva guardada." };

    const pushed = await applyToDevice(loaded, record.newConfig, record);
    await audit(loaded, "CALIBRATION_ACTIVATED", "reposta", user);
    revalidateCalibration(loaded);
    return { success: true, data: { pushed } };
}

/** Deleting the one in use hands over to the next most recent, or leaves the channel uncalibrated. */
export async function deleteCalibrationAction(recordId: string): Promise<CalibrationEditResult> {
    let user;
    try {
        user = await requireUser();
    } catch {
        return { success: false, error: "Não autenticado." };
    }

    const loaded = await loadRecord(String(recordId));
    if (!loaded) return { success: false, error: "Calibração não encontrada." };
    const { record, siblings, isActive, running } = loaded;
    if (isActive && running) return { success: false, error: LOCKED };

    let pushed = true;
    if (isActive) {
        const next = siblings.find((s) => s.id !== record.id && s.newConfig);
        pushed = await applyToDevice(loaded, next?.newConfig ?? null, {
            calibratedAt: next?.calibratedAt ?? null,
            validUntil: next?.validUntil ?? null,
        });
    }
    await prisma.calibrationRecord.delete({ where: { id: record.id } });

    await audit(loaded, "CALIBRATION_DELETED", "eliminada", user);
    revalidateCalibration(loaded);
    return { success: true, data: { pushed } };
}
