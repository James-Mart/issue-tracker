export const implementLevels = ["low", "mid", "high"] as const;
export const planLevels = ["low", "high"] as const;

export type ImplementLevel = (typeof implementLevels)[number];
export type PlanLevel = (typeof planLevels)[number];
