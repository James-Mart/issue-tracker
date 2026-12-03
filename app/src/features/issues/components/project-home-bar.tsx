import { useMemo } from "react";
import { Link } from "react-router-dom";
import { tabTriggerClassName } from "@/components/ui/tab-button";
import {
  PROJECT_HOME_PEER_LABELS,
  projectHomePeerHref,
  type ProjectHomePeer,
} from "../lib/project-home";

type HomePeerLink = {
  id: ProjectHomePeer;
  label: string;
  to: string;
};

const PROJECT_HOME_TAB_PEERS: ProjectHomePeer[] = [
  "structure",
  "overview",
];

export function ProjectHomeBar({
  projectId,
  showSupportingDocsTab,
  active,
}: {
  projectId: string;
  showSupportingDocsTab: boolean;
  active: ProjectHomePeer;
}) {
  const peers = useMemo(() => {
    const links: HomePeerLink[] = PROJECT_HOME_TAB_PEERS.map((peer) => ({
      id: peer,
      label: PROJECT_HOME_PEER_LABELS[peer],
      to: projectHomePeerHref(projectId, peer),
    }));
    if (showSupportingDocsTab) {
      links.push({
        id: "supportingDocs",
        label: PROJECT_HOME_PEER_LABELS.supportingDocs,
        to: projectHomePeerHref(projectId, "supportingDocs"),
      });
    }
    return links;
  }, [projectId, showSupportingDocsTab]);

  return (
    <nav
      aria-label="Project home"
      className="flex shrink-0 flex-wrap gap-1 border-b border-border shell:flex-nowrap"
    >
      {peers.map((peer) => {
        const selected = active === peer.id;
        return (
          <Link
            key={peer.id}
            to={peer.to}
            replace
            aria-current={selected ? "page" : undefined}
            className={tabTriggerClassName(selected)}
          >
            {peer.label}
          </Link>
        );
      })}
    </nav>
  );
}
