"use client";

import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, FolderOpen } from "lucide-react";
import type { ExperimentProjectOption } from "@/lib/experiment-project-options";
import { useDiscardGuard } from "@/hooks/useDiscardGuard";
import { NewExperimentForm } from "@/components/NewExperimentForm";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";

interface NewExperimentDialogProps {
    /** Projects to choose from. With exactly one and `fixedProject`, the picker is skipped. */
    projects: ExperimentProjectOption[];
    /** Opened from inside a project: no picker, no way back to one. */
    fixedProject?: boolean;
    /** Reactor to tick on open - the dashboard panel it was started from. */
    deviceId?: string;
    /** The button that opens the dialog. */
    children: ReactNode;
}

/**
 * New experiment from anywhere. Starts by choosing the project - an experiment
 * always belongs to one, and only that project's reactors can run it - then shows
 * the same form as the project's own "Nova experiência" page.
 */
export function NewExperimentDialog({ projects, fixedProject = false, deviceId, children }: NewExperimentDialogProps) {
    const [open, setOpen] = useState(false);
    const [projectId, setProjectId] = useState<string | null>(fixedProject ? (projects[0]?.id ?? null) : null);
    const [dirty, setDirty] = useState(false);

    const guard = useDiscardGuard({
        dirty,
        setOpen,
        onDiscard: () => {
            setDirty(false);
            if (!fixedProject) setProjectId(null);
        },
    });

    const project = projects.find((p) => p.id === projectId) ?? null;

    function free(p: ExperimentProjectOption) {
        return p.devices.filter((d) => !d.isAllocated && d.status === "ACTIVE").length;
    }

    return (
        <Dialog open={open} onOpenChange={guard.onOpenChange}>
            <DialogTrigger asChild>{children}</DialogTrigger>
            <DialogContent onInteractOutside={guard.onInteractOutside} className="sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>Nova experiência</DialogTitle>
                    <DialogDescription>
                        {project ? `Em ${project.name}` : "Escolha o projeto a que a experiência pertence."}
                    </DialogDescription>
                </DialogHeader>

                {/* One height for both steps, so the dialog does not jump when the form
                    replaces the project list. */}
                <div className="-mx-4 h-[min(34rem,70vh)] overflow-y-auto px-4">
                    {project ? (
                        <>
                            {!fixedProject && (
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="-ml-2 mb-3"
                                    onClick={() => {
                                        setProjectId(null);
                                        setDirty(false);
                                    }}
                                >
                                    <ChevronLeft className="size-4" aria-hidden />
                                    Outro projeto
                                </Button>
                            )}
                            <NewExperimentForm
                                key={project.id}
                                projectId={project.id}
                                devices={project.devices}
                                initialDeviceIds={deviceId && project.devices.some((d) => d.id === deviceId && !d.isAllocated) ? [deviceId] : []}
                                onDirtyChange={setDirty}
                                inDialog
                            />
                        </>
                    ) : projects.length === 0 ? (
                        <p className="py-8 text-center text-sm text-muted-foreground">
                            {deviceId
                                ? "Este reator não está em nenhum projeto. Associe-o a um projeto primeiro."
                                : "Ainda não há projetos. Crie um projeto e associe-lhe reatores primeiro."}
                        </p>
                    ) : (
                        <ul className="space-y-2">
                            {projects.map((p) => {
                                const available = free(p);
                                return (
                                    <li key={p.id}>
                                        <button
                                            type="button"
                                            onClick={() => setProjectId(p.id)}
                                            className="flex w-full items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                        >
                                            <FolderOpen className="size-4 shrink-0 text-brand" aria-hidden />
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate font-medium">{p.name}</span>
                                                <span className="block text-xs text-muted-foreground">
                                                    {p.devices.length === 0
                                                        ? "Sem reatores associados"
                                                        : `${available} de ${p.devices.length} reator${p.devices.length === 1 ? "" : "es"} livre${available === 1 ? "" : "s"}`}
                                                </span>
                                            </span>
                                            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </div>
            </DialogContent>
            {guard.confirm}
        </Dialog>
    );
}
