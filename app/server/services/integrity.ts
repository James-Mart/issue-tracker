import { PARENT_KINDS } from "../issue-constants.js";
import {
  type Issue,
  type IssueKind,
  type Problem,
} from "../schemas.js";
import { siblingGroupKey } from "../order.js";
import { projectContaining } from "./subtree.js";

function checkDuplicateOrder(issues: Issue[], problems: Problem[]): void {
  const buckets = new Map<string, Issue[]>();
  for (const issue of issues) {
    const key = siblingGroupKey(issue);
    const bucket = buckets.get(key) ?? [];
    bucket.push(issue);
    buckets.set(key, bucket);
  }
  for (const bucket of buckets.values()) {
    const seen = new Map<number, string>();
    for (const issue of bucket) {
      const prior = seen.get(issue.order);
      if (prior) {
        problems.push({
          id: issue.id,
          message: `duplicate order ${issue.order} in sibling group (also used by "${prior}")`,
        });
      } else {
        seen.set(issue.order, issue.id);
      }
    }
  }
}

function formatExpectedKinds(expectedKinds: readonly IssueKind[]): string {
  if (expectedKinds.length === 1) return `a ${expectedKinds[0]}`;
  return `one of: ${expectedKinds.join(", ")}`;
}

function checkReferent(
  issue: Issue,
  refId: string,
  expectedKinds: readonly IssueKind[],
  relation: string,
  byId: Map<string, Issue>,
  problems: Problem[],
): void {
  const referent = byId.get(refId);
  if (!referent) {
    problems.push({
      id: issue.id,
      message: `${relation} references unknown issue "${refId}"`,
    });
    return;
  }
  if (!expectedKinds.includes(referent.kind)) {
    problems.push({
      id: issue.id,
      message: `${relation} "${refId}" must be ${formatExpectedKinds(expectedKinds)}, not a ${referent.kind}`,
    });
  }
}

// A Story's `stackedOn` peer must be a Story under the same work root.
function checkStackedOnInSameRoot(
  story: Extract<Issue, { kind: "story" }>,
  stackedOn: string,
  byId: Map<string, Issue>,
  problems: Problem[],
): void {
  checkReferent(story, stackedOn, ["story"], "stackedOn", byId, problems);
  const referent = byId.get(stackedOn);
  if (referent?.kind === "story" && referent.partOf !== story.partOf) {
    problems.push({
      id: story.id,
      message: `stackedOn "${stackedOn}" must be in the same work root`,
    });
  }
}

function stackCycles(
  issues: Issue[],
  byId: Map<string, Issue>,
): Set<string> {
  const edges = new Map<string, string[]>();
  for (const issue of issues) {
    if (issue.kind === "story" && issue.stackedOn && byId.get(issue.stackedOn)?.kind === "story") {
      edges.set(issue.id, [issue.stackedOn]);
    }
  }

  const inCycle = new Set<string>();
  const visiting = new Set<string>();
  const done = new Set<string>();
  const stack: string[] = [];

  const visit = (id: string): void => {
    visiting.add(id);
    stack.push(id);
    for (const next of edges.get(id) ?? []) {
      if (visiting.has(next)) {
        for (let i = stack.lastIndexOf(next); i < stack.length; i += 1) {
          inCycle.add(stack[i]);
        }
      } else if (!done.has(next)) {
        visit(next);
      }
    }
    stack.pop();
    visiting.delete(id);
    done.add(id);
  };

  for (const id of edges.keys()) if (!done.has(id)) visit(id);
  return inCycle;
}

export function checkIntegrity(issues: Issue[]): Problem[] {
  const problems: Problem[] = [];
  const byId = new Map(issues.map((issue) => [issue.id, issue]));

  for (const issue of issues) {
    const expectedParents = PARENT_KINDS[issue.kind];
    if (expectedParents.length > 0 && "partOf" in issue && issue.partOf) {
      checkReferent(
        issue,
        issue.partOf,
        expectedParents,
        "partOf",
        byId,
        problems,
      );
    }
    if (issue.kind === "story" && issue.stackedOn) {
      checkStackedOnInSameRoot(issue, issue.stackedOn, byId, problems);
    }
  }

  for (const id of stackCycles(issues, byId)) {
    problems.push({
      id,
      message: "part of a stackedOn dependency cycle",
    });
  }

  checkDuplicateOrder(issues, problems);
  checkClosedCatalogLabels(issues, byId, problems);
  checkReviewSources(issues, byId, problems);
  checkDerivedWorkRoots(issues, byId, problems);

  return problems;
}

/**
 * A source has at most one unarchived derived work root, and no chain of
 * `source` ids leads back to the work root it starts from.
 */
function checkDerivedWorkRoots(
  issues: Issue[],
  byId: Map<string, Issue>,
  problems: Problem[],
): void {
  const derivedRootOf = new Map<string, string>();
  for (const issue of issues) {
    if (issue.kind !== "root" || issue.source === undefined) continue;
    if (!issue.archived) {
      const prior = derivedRootOf.get(issue.source);
      if (prior) {
        problems.push({
          id: issue.id,
          message: `source "${issue.source}" already has unarchived derived work root "${prior}"`,
        });
      } else {
        derivedRootOf.set(issue.source, issue.id);
      }
    }
    const seen = new Set([issue.id]);
    let cursor = byId.get(issue.source);
    while (cursor?.kind === "root" && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      cursor = cursor.source === undefined ? undefined : byId.get(cursor.source);
    }
    if (cursor?.id === issue.id) {
      problems.push({ id: issue.id, message: "part of a source cycle" });
    }
  }
}

function checkReviewSources(
  issues: Issue[],
  byId: Map<string, Issue>,
  problems: Problem[],
): void {
  const reviewOfStory = new Map<string, string>();
  for (const issue of issues) {
    if (issue.kind !== "review") continue;
    if (!issue.story && !issue.pr) {
      problems.push({
        id: issue.id,
        message: "review needs a story or a pull request",
      });
      continue;
    }
    if (!issue.story) continue;
    checkReferent(issue, issue.story, ["story"], "story", byId, problems);
    const story = byId.get(issue.story);
    if (story?.kind === "story" && projectContaining(story, byId) !== issue.partOf) {
      problems.push({
        id: issue.id,
        message: `story "${issue.story}" must be in the same Project`,
      });
    }
    const prior = reviewOfStory.get(issue.story);
    if (prior) {
      problems.push({
        id: issue.id,
        message: `story "${issue.story}" already has review "${prior}"`,
      });
    } else {
      reviewOfStory.set(issue.story, issue.id);
    }
  }
}

function checkClosedCatalogLabels(
  issues: Issue[],
  byId: Map<string, Issue>,
  problems: Problem[],
): void {
  for (const issue of issues) {
    if (issue.kind !== "story" || !issue.labels?.length) continue;
    const projectId = projectContaining(issue, byId);
    const project = projectId ? byId.get(projectId) : undefined;
    const catalog = new Set(
      project?.kind === "project"
        ? (project.labels ?? []).map((label) => label.id)
        : [],
    );
    for (const labelId of issue.labels) {
      if (!catalog.has(labelId)) {
        problems.push({
          id: issue.id,
          message: `labels references unknown catalog id "${labelId}"`,
        });
      }
    }
  }
}

export function problemsForIds(
  ids: ReadonlySet<string>,
  issues: Issue[],
): Problem[] {
  return checkIntegrity(issues).filter((problem) => ids.has(problem.id));
}

export function problemsFor(id: string, issues: Issue[]): Problem[] {
  return checkIntegrity(issues).filter((problem) => problem.id === id);
}
