import type { FunnelInput } from "@retrace/shared";

export type Funnel = FunnelInput & { id: string };

/** Sessions that got to a step, and the median time from the step before. Null when nobody got there. */
export type StepCount = { sessions: number; medianMs: number | null };
/** A null name means that it is not known, or that there is none. */
export type FunnelGroup = { name: string | null; steps: StepCount[] };
export type FunnelCounts = Record<"all" | "device" | "referrer", FunnelGroup[]>;
