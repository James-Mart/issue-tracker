export const DECOMPOSER_SLOTS = ["primary", "secondary"] as const;

export type DecomposerSlot = (typeof DECOMPOSER_SLOTS)[number];
