import { prisma } from "@/lib/core/prisma";

/** One reactor as the new-experiment form offers it. */
export interface ExperimentDeviceOption {
    id: string;
    name: string | null;
    serialNumber: string;
    status: string;
    /** Already attached to a PLANNED/RUNNING/PAUSED run - createExperimentAction rejects it. */
    isAllocated: boolean;
    sensors: string[];
}

export interface ExperimentProjectOption {
    id: string;
    name: string;
    devices: ExperimentDeviceOption[];
}

/**
 * Projects with the reactors a new experiment could use, shaped for
 * NewExperimentForm. Pass `projectId` to load just one.
 */
export async function getExperimentProjectOptions(projectId?: string): Promise<ExperimentProjectOption[]> {
    const projects = await prisma.project.findMany({
        where: { departmentId: process.env.DEPARTMENT_ID, ...(projectId ? { id: projectId } : {}) },
        orderBy: { name: "asc" },
        select: {
            id: true,
            name: true,
            devices: {
                orderBy: { name: "asc" },
                select: {
                    id: true,
                    name: true,
                    serialNumber: true,
                    status: true,
                    config: true,
                    experiments: { where: { status: { in: ["PLANNED", "RUNNING", "PAUSED"] } }, select: { id: true } },
                },
            },
        },
    });

    return projects.map((project) => ({
        id: project.id,
        name: project.name,
        devices: project.devices.map((d) => ({
            id: d.id,
            name: d.name,
            serialNumber: d.serialNumber,
            status: d.status,
            isAllocated: d.experiments.length > 0,
            sensors: ((d.config as { sensors?: string[] } | null)?.sensors) ?? [],
        })),
    }));
}
