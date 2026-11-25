"use client";

import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalibrationWizard } from "@/components/CalibrationWizard";

interface CalibrationLauncherProps {
    deviceId: string;
    serialNumber: string;
    /** Channel key from REACTOR_CALIBRATION - "ph", "turbidity", ... */
    metric: string;
    /** Set while the reactor is in a RUNNING experiment - same rule as CalibrationTable. */
    lockedReason?: string;
    className?: string;
    children: ReactNode;
}

/**
 * A dashboard row that opens the calibration wizard for one channel in place,
 * instead of sending the operator to the device page to find the same button.
 */
export function CalibrationLauncher({ deviceId, serialNumber, metric, lockedReason, className, children }: CalibrationLauncherProps) {
    const [open, setOpen] = useState(false);
    const router = useRouter();

    return (
        <>
            <button
                type="button"
                className={className}
                aria-disabled={lockedReason ? true : undefined}
                title={lockedReason}
                onClick={() => (lockedReason ? toast.info(lockedReason) : setOpen(true))}
            >
                {children}
            </button>
            {/* Portaled: rendered in place, the wizard inherits the row's text colour
                (red on an expired line) and sits inside the panel's stacking context. */}
            {open &&
                createPortal(
                    <CalibrationWizard
                        deviceId={deviceId}
                        serialNumber={serialNumber}
                        metricKey={metric}
                        onClose={() => {
                            setOpen(false);
                            router.refresh();
                        }}
                    />,
                    document.body
                )}
        </>
    );
}
