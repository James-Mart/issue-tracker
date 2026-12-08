import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogField,
  DialogFields,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { PinEditorCatalog, PinView } from "@server/services/model-pins";
import { useSaveModelPin } from "../api/mutations";
import {
  buildPinSave,
  choicesAdvertisedBy,
  completeParams,
  findCatalogModel,
  initialPinEditorDraft,
  pinEditorKind,
  suggestPinId,
  type CatalogModel,
  type ModelPinSave,
  type PinEditorDraft,
  type PinEditorKind,
  type PinEditorTarget,
} from "../lib/pin-draft";

const EDITOR_COPY: Record<
  PinEditorKind,
  { title: string; description: string; save: string; saving: string }
> = {
  create: {
    title: "New model pin",
    description:
      "Pick a catalog model, set every parameter it advertises, then name the pin.",
    save: "Create pin",
    saving: "Creating…",
  },
  settings: {
    title: "Edit settings pin",
    description:
      "Change the nickname, base model, or parameter values. The pin id stays fixed.",
    save: "Save pin",
    saving: "Saving…",
  },
  override: {
    title: "Override built-in pin",
    description:
      "Change the nickname or parameter values. Reset the override from the pin list to return to the built-in.",
    save: "Save override",
    saving: "Saving…",
  },
};

const FIELD_HINT_CLASS = "text-xs text-muted-foreground";

function BaseModelField({
  kind,
  pin,
  catalog,
  baseModel,
  model,
  onBaseModelChange,
}: {
  kind: PinEditorKind;
  pin: PinView | undefined;
  catalog: PinEditorCatalog;
  baseModel: string;
  model: CatalogModel | undefined;
  onBaseModelChange: (id: string) => void;
}) {
  const controlId = useId();
  const goneBaseModel =
    pin && !findCatalogModel(catalog, pin.baseModel) ? pin.baseModel : undefined;

  if (kind === "override") {
    return (
      <DialogField>
        <Label htmlFor={controlId}>Base model</Label>
        <Select value={baseModel} disabled>
          <SelectTrigger id={controlId} data-testid="model-pin-editor-base-model">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={baseModel}>
              {model?.displayName ?? baseModel}
            </SelectItem>
          </SelectContent>
        </Select>
        <p className={FIELD_HINT_CLASS}>
          Defined in code{goneBaseModel ? " · not in catalog" : null}
        </p>
      </DialogField>
    );
  }

  return (
    <DialogField>
      <Label htmlFor={controlId}>Base model</Label>
      <Select value={baseModel} onValueChange={onBaseModelChange}>
        <SelectTrigger id={controlId} data-testid="model-pin-editor-base-model">
          <SelectValue placeholder="Select a base model" />
        </SelectTrigger>
        <SelectContent>
          {catalog.models.map((option) => (
            <SelectItem key={option.id} value={option.id}>
              {option.displayName}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {goneBaseModel ? (
        <p className={FIELD_HINT_CLASS}>
          <span className="font-mono">{goneBaseModel}</span> is not in the
          catalog. Pick a base model.
        </p>
      ) : null}
    </DialogField>
  );
}

function ParamField({
  param,
  value,
  onChange,
}: {
  param: CatalogModel["parameters"][number];
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  const controlId = useId();
  return (
    <DialogField>
      <Label htmlFor={controlId}>{param.displayName ?? param.id}</Label>
      <Select value={value ?? ""} onValueChange={onChange}>
        <SelectTrigger
          id={controlId}
          aria-required="true"
          data-testid={`model-pin-editor-param-${param.id}`}
        >
          <SelectValue placeholder="Select a value" />
        </SelectTrigger>
        <SelectContent>
          {param.values.map((choice) => (
            <SelectItem key={choice} value={choice}>
              {choice}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </DialogField>
  );
}

function PinIdField({
  pin,
  value,
  onChange,
}: {
  pin: PinView | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  const controlId = useId();
  const hintId = useId();
  if (pin) {
    return (
      <DialogField>
        <Label htmlFor={controlId}>Pin id</Label>
        <output
          id={controlId}
          data-testid="model-pin-editor-id"
          className="break-all font-mono text-sm text-muted-foreground"
        >
          {pin.id}
        </output>
      </DialogField>
    );
  }
  return (
    <DialogField>
      <Label htmlFor={controlId}>Pin id</Label>
      <Input
        id={controlId}
        data-testid="model-pin-editor-id"
        className="font-mono"
        autoComplete="off"
        spellCheck={false}
        aria-describedby={hintId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={hintId} className={FIELD_HINT_CLASS}>
        Suggested from the base model and values; editable until the first
        save. Tier-style ids such as{" "}
        <span className="font-mono text-foreground">opus-high</span> stay true
        when the pin moves to a new model.
      </p>
    </DialogField>
  );
}

function PinEditorBody({
  target,
  catalog,
  takenIds,
  pending,
  error,
  onCancel,
  onSave,
}: {
  target: PinEditorTarget;
  catalog: PinEditorCatalog;
  takenIds: ReadonlySet<string>;
  pending: boolean;
  error: Error | null;
  onCancel: () => void;
  onSave: (save: ModelPinSave) => void;
}) {
  const kind = pinEditorKind(target);
  const pin = target.mode === "edit" ? target.pin : undefined;
  const copy = EDITOR_COPY[kind];
  const nicknameId = useId();

  const [draft, setDraft] = useState<PinEditorDraft>(() =>
    initialPinEditorDraft(target, catalog),
  );
  const [typedId, setTypedId] = useState<string | null>(null);

  const model = findCatalogModel(catalog, draft.baseModel);
  const params = completeParams(model, draft.choices);
  const pinId =
    typedId ?? (model ? suggestPinId(model, draft.choices, takenIds) : "");
  const canSave = params !== null && (pin !== undefined || pinId.trim() !== "");

  const changeBaseModel = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      baseModel: id,
      choices: choicesAdvertisedBy(findCatalogModel(catalog, id), prev.choices),
    }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || params === null) return;
    onSave(buildPinSave(target, { ...draft, pinId, params }));
  };

  return (
    <DialogContent
      data-testid="model-pin-editor-dialog"
      className="bottom-0 left-0 top-auto flex max-h-[90dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col overflow-hidden rounded-b-none pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:bottom-auto sm:left-1/2 sm:top-1/2 sm:max-h-[min(calc(100dvh-2rem),48rem)] sm:max-w-[72ch] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg sm:pb-5"
    >
      <form
        onSubmit={handleSubmit}
        className="flex min-h-0 flex-1 flex-col gap-4"
      >
        <DialogHeader className="shrink-0 pr-6 text-left">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-y-contain px-1 py-0.5">
          <DialogFields>
            <BaseModelField
              kind={kind}
              pin={pin}
              catalog={catalog}
              baseModel={draft.baseModel}
              model={model}
              onBaseModelChange={changeBaseModel}
            />
            {model?.parameters.map((param) => (
              <ParamField
                key={`${model.id}:${param.id}`}
                param={param}
                value={draft.choices[param.id]}
                onChange={(value) =>
                  setDraft((prev) => ({
                    ...prev,
                    choices: { ...prev.choices, [param.id]: value },
                  }))
                }
              />
            ))}
            <PinIdField pin={pin} value={pinId} onChange={setTypedId} />
            <DialogField>
              <Label htmlFor={nicknameId}>Nickname (optional)</Label>
              <Input
                id={nicknameId}
                data-testid="model-pin-editor-nickname"
                placeholder="Optional display name"
                autoComplete="off"
                value={draft.nickname}
                onChange={(event) => {
                  const nickname = event.target.value;
                  setDraft((prev) => ({ ...prev, nickname }));
                }}
              />
            </DialogField>
          </DialogFields>
          {error ? (
            <p
              role="alert"
              data-testid="model-pin-editor-error"
              className="text-sm text-destructive"
            >
              {error.message}
            </p>
          ) : null}
        </div>
        <DialogFooter className="shrink-0 border-t border-border pt-3">
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={pending || !canSave}
            aria-busy={pending || undefined}
            data-testid="model-pin-editor-save"
          >
            {pending ? copy.saving : copy.save}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/**
 * Create a settings pin, edit one, or override a built-in. Saves go through
 * the pin service; a refusal shows its reason in the dialog.
 */
export function ModelPinEditorDialog({
  target,
  catalog,
  takenIds,
  onClose,
}: {
  target: PinEditorTarget | null;
  catalog: PinEditorCatalog;
  takenIds: ReadonlySet<string>;
  onClose: () => void;
}) {
  const savePin = useSaveModelPin();
  const open = target !== null;
  const { reset } = savePin;

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && !savePin.isPending) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {target ? (
        <PinEditorBody
          key={target.mode === "edit" ? target.pin.id : "create"}
          target={target}
          catalog={catalog}
          takenIds={takenIds}
          pending={savePin.isPending}
          error={savePin.error}
          onCancel={() => handleOpenChange(false)}
          onSave={(save) => savePin.mutate(save, { onSuccess: onClose })}
        />
      ) : null}
    </Dialog>
  );
}
