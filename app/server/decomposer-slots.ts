export const DECOMPOSER_SLOTS = ["primary", "secondary"] as const;

export type DecomposerSlot = (typeof DECOMPOSER_SLOTS)[number];

/** The proposal slot a decomposition's or an Update's decomposer shapes. */
export const DECOMPOSITION_SLOT: DecomposerSlot = "primary";
