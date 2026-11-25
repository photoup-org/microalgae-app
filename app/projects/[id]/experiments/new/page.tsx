import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { getExperimentProjectOptions } from "@/lib/experiment-project-options";
import { AppShell } from "@/components/AppShell";
import { NewExperimentForm } from "@/components/NewExperimentForm";

export const dynamic = "force-dynamic";

export default async function NewExperimentPage({ params }: PageProps<"/projects/[id]/experiments/new">) {
    const { id } = await params;

    const [project] = await getExperimentProjectOptions(id);
    if (!project) notFound();

    return (
        <AppShell>
            <Link href={`/projects/${project.id}`} className="mb-6 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
                <ChevronLeft className="size-4" aria-hidden />
                {project.name}
            </Link>

            <h1 className="mb-6 text-2xl font-semibold tracking-tight">Nova experiência</h1>

            <NewExperimentForm projectId={project.id} devices={project.devices} />
        </AppShell>
    );
}
