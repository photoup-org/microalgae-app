"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Info, MoreVertical, Download } from "lucide-react";
import { updateDeviceFirmwareAction } from "@/actions/devices";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * A device row's "..." menu. "Atualizar firmware" asks the edge to check for a
 * release and update this node now, instead of waiting for the fleet rollout.
 */
export function DeviceRowMenu({ device }: { device: { id: string; name: string; running: boolean } }) {
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [pending, startTransition] = useTransition();
    const blocked = device.running ? "Termine ou pause a experiência deste reator antes de atualizar o firmware." : undefined;

    function update() {
        startTransition(async () => {
            const result = await updateDeviceFirmwareAction(device.id);
            if (!result.success) {
                toast.error(result.error);
                return;
            }
            setConfirmOpen(false);
            // Asynchronous on the edge: the version column changes once the node
            // reboots and republishes its metadata, a minute or two later.
            toast.success(`Atualização pedida para ${device.name}. A versão muda quando o nó reiniciar.`);
        });
    }

    return (
        <>
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`Opções de ${device.name}`}>
                        <MoreVertical className="size-4" aria-hidden />
                    </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-52">
                    <DropdownMenuItem asChild>
                        <Link href={`/devices/${device.id}`} className="whitespace-nowrap">
                            <Info className="size-4" />
                            Detalhes
                        </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                        className="whitespace-nowrap"
                        disabled={Boolean(blocked)}
                        title={blocked}
                        onClick={() => setConfirmOpen(true)}
                    >
                        <Download className="size-4" />
                        Atualizar firmware
                    </DropdownMenuItem>
                </DropdownMenuContent>
            </DropdownMenu>

            <ConfirmDialog
                open={confirmOpen}
                onOpenChange={setConfirmOpen}
                title={`Atualizar o firmware de ${device.name}?`}
                description="O servidor local procura a versão mais recente e envia-a a este nó, se for mais nova. O nó reinicia e fica sem leituras durante cerca de um minuto."
                confirmLabel="Atualizar firmware"
                destructive={false}
                pending={pending}
                onConfirm={update}
            />
        </>
    );
}
