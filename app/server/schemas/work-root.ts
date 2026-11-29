import { z } from "zod";
import { rootSchema } from "./issue.js";

// `<effortId>/roots/<rootId>/root.json`. The graph's `kind`, `partOf`,
// `effort`, and `title` come from where the file sits; the graph's
// `mergeBaseOverride` is stored as `mergeBase`.
export const workRootRecordSchema = rootSchema
  .omit({ kind: true, partOf: true, effort: true, title: true, mergeBaseOverride: true })
  .extend({ mergeBase: z.string().min(1).optional() })
  .strict();

export type WorkRootRecord = z.infer<typeof workRootRecordSchema>;
