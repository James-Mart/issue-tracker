export const backupKeys = {
  all: ["backup"] as const,
  current: () => [...backupKeys.all, "current"] as const,
};

export const decomposerModelKeys = {
  all: ["decomposer-models"] as const,
  current: () => [...decomposerModelKeys.all, "current"] as const,
};

export const discriminatorKeys = {
  all: ["discriminator"] as const,
  current: () => [...discriminatorKeys.all, "current"] as const,
};
