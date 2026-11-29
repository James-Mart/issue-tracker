import type { Command } from "commander";
import {
  readCliFileArg,
  resolveDescription,
  withCreateDescriptionOptions,
  type CreateDescriptionOpts,
} from "./cli-io.js";
import { assertAllowedAgentModelSlug } from "./server/agent-model-slugs.js";
import { KIND_CAPABILITIES } from "./server/kind.js";
import { PARENT_KINDS } from "./server/issue-constants.js";
import {
  type CreateInput,
  type IssueKind,
} from "./server/schemas.js";
import { create } from "./server/services/issues.js";
import { startStoryReview } from "./server/services/reviews.js";

type Run = (action: () => unknown) => Promise<void>;

type CreateOpts = CreateDescriptionOpts & {
  partOf?: string;
  assignee?: string;
  stackedOn?: string;
  stakeholder?: string;
};

function withCreateKindOptions(cmd: Command, kind: IssueKind): Command {
  const parentKinds = PARENT_KINDS[kind];
  if (parentKinds.length > 0) {
    const label = parentKinds.join("|");
    const help =
      parentKinds.length === 1
        ? `parent ${parentKinds[0]} id`
        : `parent ${parentKinds.join(" or ")} id`;
    cmd = cmd.requiredOption(`--part-of <${label}>`, help);
  }
  if (KIND_CAPABILITIES[kind].assignee) {
    cmd = cmd.option("--assignee <who>", "assignee id");
  }
  if (kind === "story") {
    cmd = cmd.option("--stacked-on <story>", "fork-point story id");
  }
  if (kind === "idea") {
    cmd = cmd.option(
      "--stakeholder <slug>",
      "planning driver model slug (omit for manual planning)",
    );
  }
  return withCreateDescriptionOptions(cmd);
}

function buildCreateInput(
  kind: IssueKind,
  title: string,
  opts: CreateOpts,
): CreateInput {
  if (opts.stakeholder !== undefined) {
    assertAllowedAgentModelSlug(opts.stakeholder);
  }
  return {
    kind,
    title,
    partOf: opts.partOf,
    stackedOn: opts.stackedOn,
    assignee: opts.assignee,
    stakeholder: opts.stakeholder,
    description: resolveDescription(opts),
  };
}

export function registerKindAdd(
  kindCmd: Command,
  kind: IssueKind,
  run: Run,
): void {
  // A work root is minted by applying a tree into its Effort.
  if (kind === "root") return;
  if (kind === "review") {
    kindCmd
      .command("add")
      .requiredOption("--story <storyId>", "story to review")
      .description("start a review of a Story, or print the review it already has")
      .action((opts: { story: string }) =>
        run(async () => (await startStoryReview(opts.story)).review),
      );
    return;
  }
  if (kind === "outline") {
    kindCmd
      .command("add")
      .description("create an outline under a project; the body is version 1")
      .requiredOption("--in <projectId>", "parent project id")
      .requiredOption("--title <title>", "outline title")
      .requiredOption(
        "--description-file <path>",
        "read the outline body from a file (use - for stdin)",
      )
      .option(
        "--source-idea <ideaId>",
        "the Idea this outline was planned from; its replay bundles move onto the outline",
      )
      .action(
        (opts: { in: string; title: string; descriptionFile: string; sourceIdea?: string }) =>
          run(() =>
            create({
              kind: "outline",
              title: opts.title,
              partOf: opts.in,
              description: readCliFileArg(opts.descriptionFile),
              sourceIdea: opts.sourceIdea,
            }),
          ),
      );
    return;
  }
  withCreateKindOptions(
    kindCmd.command("add").argument("<title>", `${kind} title`),
    kind,
  ).action((title: string, opts: CreateOpts) =>
    run(() => create(buildCreateInput(kind, title, opts))),
  );
}
