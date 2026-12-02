import type { ReactNode } from "react";
import { FIELD_LABELS } from "@server/fields";
import type { EffortDetail } from "@server/services/efforts";
import { useEffortProject } from "../hooks/use-effort-project";
import { CompactMetaBlock } from "./compact-meta";
import {
  DELIVERY_SETTINGS_LABEL,
  EffortDeliverySettings,
} from "./effort-delivery-settings";
import { EffortStakeholderField } from "./effort-stakeholder-field";
import { MetaRow } from "./meta-row";

function EffortMetaRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <MetaRow
      label={label}
      value={value}
      className="items-center sm:grid-cols-[10.5rem_13rem]"
    />
  );
}

/** Effort settings the operator edits on the detail page. */
export function EffortMeta({ effort }: { effort: EffortDetail }) {
  const project = useEffortProject(effort.partOf);
  // main until the issues list includes the parent project.
  const trunk = project?.trunk ?? "main";

  return (
    <CompactMetaBlock>
      <EffortMetaRow
        label={FIELD_LABELS.stakeholder}
        value={<EffortStakeholderField effort={effort} />}
      />
      <EffortMetaRow
        label={DELIVERY_SETTINGS_LABEL}
        value={
          <EffortDeliverySettings
            key={effort.id}
            effort={effort}
            trunk={trunk}
            inheritedPolicy={project?.mergePolicy}
          />
        }
      />
    </CompactMetaBlock>
  );
}
