import { z } from "zod";

export const codeGateVerdictSchema = z.enum(["gated", "start"]);

export type CodeGateVerdict = z.infer<typeof codeGateVerdictSchema>;

export type ConcludePlanResult = {
  concludedAt: string;
  /**
   * Set when conclude started a decomposer.
   * Absent when the gates start nothing.
   */
  sessionId?: string;
};
