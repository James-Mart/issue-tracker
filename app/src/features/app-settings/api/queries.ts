import { useEffect } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { request } from "@/lib/api/client";
import { subscribeTopic } from "@/lib/ws/transport";
import type { BackupConfig, DecomposerModels } from "@server/schemas";
import type { DiscriminatorView } from "@server/discriminator";
import type { ModelPinsView, PinEditorCatalog } from "@server/services/model-pins";
import type { ReferenceCounts } from "@server/services/model-references";
import type { BackupSurfaceState } from "@server/services/store-backup-status";
import {
  backupKeys,
  decomposerModelKeys,
  discriminatorKeys,
  modelPinsKeys,
} from "./keys";

const DISCRIMINATOR_TOPIC = "discriminator";

export type BackupStatus = {
  state: BackupSurfaceState;
  lastSuccessAt: string | null;
  error: string | null;
};

export type BackupResponse = {
  config: BackupConfig;
  status: BackupStatus;
};

export function useDecomposerModelsQuery(): UseQueryResult<DecomposerModels, Error> {
  return useQuery({
    queryKey: decomposerModelKeys.current(),
    queryFn: () => request<DecomposerModels>("/api/decomposer-models"),
  });
}

export function useBackupQuery(): UseQueryResult<BackupResponse, Error> {
  return useQuery({
    queryKey: backupKeys.current(),
    queryFn: () => request<BackupResponse>("/api/backup"),
  });
}

/** Model matrices. Refetches on every `discriminator` live frame. */
export function useDiscriminatorQuery(): UseQueryResult<DiscriminatorView, Error> {
  const qc = useQueryClient();
  useEffect(() => {
    return subscribeTopic(DISCRIMINATOR_TOPIC, () => {
      void qc.invalidateQueries({ queryKey: discriminatorKeys.current() });
    });
  }, [qc]);
  return useQuery({
    queryKey: discriminatorKeys.current(),
    queryFn: () => request<DiscriminatorView>("/api/discriminator"),
  });
}

export function useModelPinsQuery(): UseQueryResult<ModelPinsView, Error> {
  return useQuery({
    queryKey: modelPinsKeys.list(),
    queryFn: () => request<ModelPinsView>("/api/model-pins"),
  });
}

export function useModelPinsCatalogQuery(options?: {
  enabled?: boolean;
}): UseQueryResult<PinEditorCatalog, Error> {
  return useQuery({
    queryKey: modelPinsKeys.catalog(),
    queryFn: () => request<PinEditorCatalog>("/api/model-pins/catalog"),
    enabled: options?.enabled,
  });
}

export function useModelPinReferencesQuery(
  pinId: string | null,
): UseQueryResult<ReferenceCounts, Error> {
  return useQuery({
    queryKey: modelPinsKeys.references(pinId ?? ""),
    queryFn: () =>
      request<ReferenceCounts>(
        `/api/model-pins/${encodeURIComponent(pinId!)}/references`,
      ),
    enabled: pinId !== null,
    staleTime: 0,
    gcTime: 0,
  });
}
