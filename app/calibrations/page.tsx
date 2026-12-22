import { prisma } from "@/lib/core/prisma";
import { AppShell } from "@/components/AppShell";
import { CalibrationChannel, type CalibrationItem } from "@/components/calibrations/CalibrationChannel";
import { REACTOR_CALIBRATION } from "@/lib/calibration-config";
import { findActiveRecord, type CalibrationPoint, type Transform } from "@/lib/calibration-transform";

export const dynamic = "force-dynamic";

/** Every saved calibration, grouped by reactor and sensor. */
export default async function CalibrationsPage() {
    const devices = await prisma.device.findMany({
        where: { departmentId: process.env.DEPARTMENT_ID },
        select: {
            id: true,
            name: true,
            serialNumber: true,
            config: true,
            calibrationConfig: true,
            experiments: { where: { status: "RUNNING" }, select: { id: true } },
        },
        orderBy: { name: "asc" },
    });
    const records = await prisma.calibrationRecord.findMany({
        where: { deviceId: { in: devices.map((d) => d.id) }, metric: { in: Object.keys(REACTOR_CALIBRATION) } },
        orderBy: { calibratedAt: "desc" },
    });
    const now = new Date();

    const reactors = devices
        .map((device) => {
            const sensors = ((device.config ?? {}) as { sensors?: string[] }).sensors ?? [];
            const applied = (device.calibrationConfig ?? {}) as Record<string, unknown>;

            const channels = Object.keys(REACTOR_CALIBRATION).flatMap((metric) => {
                const own = records.filter((r) => r.deviceId === device.id && r.metric === metric);
                // A channel switched off later still shows the calibrations it has.
                if (own.length === 0 && sensors.length > 0 && !sensors.includes(metric)) return [];

                const active = findActiveRecord(own, applied[metric]);
                const items: CalibrationItem[] = own.map((r) => ({
                    id: r.id,
                    calibratedAt: r.calibratedAt.toISOString(),
                    validUntil: r.validUntil?.toISOString() ?? null,
                    expired: r.validUntil !== null && r.validUntil < now,
                    performedBy: r.performedBy,
                    notes: r.notes ?? "",
                    points: (r.pointsApplied ?? []) as unknown as CalibrationPoint[],
                    config: r.newConfig as unknown as Transform | null,
                    active: r.id === active?.id,
                }));
                return [{ metric, items }];
            });
            return { device, channels };
        })
        .filter((r) => r.channels.length > 0);

    return (
        <AppShell>
            <div className="mb-6">
                <h1 className="text-2xl font-semibold tracking-tight">Calibrações</h1>
                <p className="mt-1 max-w-prose text-sm text-muted-foreground">
                    Alterar uma calibração muda as leituras a partir desse momento. As que já foram gravadas ficam
                    como estão.
                </p>
            </div>

            {reactors.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border bg-surface p-8 text-center text-sm text-muted-foreground">
                    Nenhum reator com sensores calibráveis. Ligue um nó ao servidor local para que apareça aqui.
                </p>
            ) : (
                <div className="space-y-10">
                    {reactors.map(({ device, channels }) => (
                        <section key={device.id} id={device.id} className="scroll-mt-4">
                            <h2 className="mb-3 font-heading text-lg font-semibold">{device.name ?? device.serialNumber}</h2>
                            <div className="space-y-4">
                                {channels.map(({ metric, items }) => (
                                    <CalibrationChannel
                                        key={metric}
                                        deviceId={device.id}
                                        serialNumber={device.serialNumber}
                                        metric={metric}
                                        items={items}
                                        running={device.experiments.length > 0}
                                    />
                                ))}
                            </div>
                        </section>
                    ))}
                </div>
            )}
        </AppShell>
    );
}
