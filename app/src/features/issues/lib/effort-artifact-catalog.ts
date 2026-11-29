import { Hammer, Lightbulb, ListTree, Shield, type LucideIcon } from "lucide-react";

export const EFFORT_ARTIFACT_KEYS = ["idea", "outline", "work", "codeReview"] as const;

export type EffortArtifactKey = (typeof EFFORT_ARTIFACT_KEYS)[number];

export type EffortArtifactPhrase = "idea" | "outline" | "work" | "code review";

/** Visual identity of the four Effort artifacts, shared by rows and filter chips. */
export const EFFORT_ARTIFACT_CATALOG: {
  readonly [Key in EffortArtifactKey]: {
    phrase: EffortArtifactPhrase;
    label: string;
    icon: LucideIcon;
  };
} = {
  idea: { phrase: "idea", label: "Idea", icon: Lightbulb },
  outline: { phrase: "outline", label: "Outline", icon: ListTree },
  work: { phrase: "work", label: "Work", icon: Hammer },
  codeReview: { phrase: "code review", label: "Code review", icon: Shield },
};
