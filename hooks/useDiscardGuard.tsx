"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";

/**
 * Keeps a form dialog from closing on a stray click and losing what was typed.
 *
 * - A click outside the dialog never closes it (`onInteractOutside`). Step changes
 *   resize a dialog under the pointer, so "outside" is too easy to hit by accident.
 * - Esc and the X still close it, but ask first when the form is dirty.
 *
 * Pass `onOpenChange` to <Dialog> and `onInteractOutside` to <DialogContent>, and
 * render `confirm` anywhere inside the component.
 */
export function useDiscardGuard({
    dirty,
    setOpen,
    onDiscard,
}: {
    dirty: boolean;
    setOpen: (open: boolean) => void;
    /** Runs after the dialog closes - reset the form here. */
    onDiscard?: () => void;
}) {
    const [confirming, setConfirming] = useState(false);

    function close() {
        setOpen(false);
        onDiscard?.();
    }

    return {
        onOpenChange(next: boolean) {
            if (next) setOpen(true);
            else if (dirty) setConfirming(true);
            else close();
        },
        onInteractOutside(event: Event) {
            event.preventDefault();
        },
        confirm: (
            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title="Descartar alterações?"
                description="O que preencheu neste formulário perde-se."
                confirmLabel="Descartar"
                cancelLabel="Continuar a editar"
                onConfirm={() => {
                    setConfirming(false);
                    close();
                }}
            />
        ),
    };
}
