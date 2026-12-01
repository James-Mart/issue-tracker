/** Blank or whitespace-only text stores as no reason. */
export function storedAttentionReason(draft: string): string | null {
  const trimmed = draft.trim();
  return trimmed === "" ? null : trimmed;
}

/** Patch shape for toggling needs-attention (clears reason when off). */
export function needsAttentionPatch(needsAttention: boolean):
  | { needsAttention: true }
  | { needsAttention: false; attentionReason: null } {
  return needsAttention
    ? { needsAttention: true }
    : { needsAttention: false, attentionReason: null };
}
