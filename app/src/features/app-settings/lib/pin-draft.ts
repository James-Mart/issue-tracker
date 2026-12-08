import type { CreateModelPinBody, EditModelPinBody } from "@server/schemas";
import type {
  PinEditorCatalog,
  PinParam,
  PinView,
} from "@server/services/model-pins";
import { firstFreeSuffixedName, slugify } from "@server/services/slug";

export type CatalogModel = PinEditorCatalog["models"][number];

/** Parameter values chosen so far, by parameter id; an unset parameter is absent. */
export type ParamChoices = Readonly<Record<string, string>>;

/** What the pin editor opens on: a new settings pin, or an existing pin to edit or override. */
export type PinEditorTarget = { mode: "create" } | { mode: "edit"; pin: PinView };

/**
 * `create` names a new settings pin; `settings` edits one, base model
 * included; `override` changes a built-in's nickname and values only.
 */
export type PinEditorKind = "create" | "settings" | "override";

/** One pin service write: a create, or an edit / override of an existing pin. */
export type ModelPinSave =
  | { mode: "create"; body: CreateModelPinBody }
  | { mode: "edit"; id: string; patch: EditModelPinBody };

/** The editable fields of an open pin editor. */
export type PinEditorDraft = {
  baseModel: string;
  choices: ParamChoices;
  nickname: string;
};

export function pinEditorKind(target: PinEditorTarget): PinEditorKind {
  if (target.mode === "create") return "create";
  return target.pin.builtIn ? "override" : "settings";
}

export function findCatalogModel(
  catalog: PinEditorCatalog,
  id: string,
): CatalogModel | undefined {
  return catalog.models.find((model) => model.id === id);
}

/**
 * The choices `model` still advertises, so moving a draft to another base
 * model keeps shared settings and leaves every other parameter unset.
 */
export function choicesAdvertisedBy(
  model: CatalogModel | undefined,
  choices: ParamChoices,
): ParamChoices {
  const kept: Record<string, string> = {};
  for (const param of model?.parameters ?? []) {
    const value = choices[param.id];
    if (value !== undefined && param.values.includes(value)) {
      kept[param.id] = value;
    }
  }
  return kept;
}

/**
 * The draft an editor opens with. An existing pin keeps only the values its
 * base model still advertises. A settings pin whose base model left the
 * catalog opens with no base model, since saving needs one the catalog has;
 * a built-in keeps the base model defined in code.
 */
export function initialPinEditorDraft(
  target: PinEditorTarget,
  catalog: PinEditorCatalog,
): PinEditorDraft {
  if (target.mode === "create") {
    return { baseModel: "", choices: {}, nickname: "" };
  }
  const { pin } = target;
  const model = findCatalogModel(catalog, pin.baseModel);
  return {
    baseModel: pin.builtIn || model ? pin.baseModel : "",
    choices: choicesAdvertisedBy(
      model,
      Object.fromEntries(pin.params.map((param) => [param.id, param.value])),
    ),
    nickname: pin.nickname ?? "",
  };
}

/**
 * Every parameter `model` advertises with its chosen value, in advertised
 * order; `null` while the model is unknown or any parameter is unset.
 */
export function completeParams(
  model: CatalogModel | undefined,
  choices: ParamChoices,
): PinParam[] | null {
  if (!model) return null;
  const params: PinParam[] = [];
  for (const param of model.parameters) {
    const value = choices[param.id];
    if (value === undefined) return null;
    params.push({ id: param.id, value });
  }
  return params;
}

/**
 * A kebab-case pin id from the base model and the chosen values, e.g.
 * `claude-opus-5-5-high-fast`. A `true` value contributes its parameter id
 * and a `false` value contributes nothing, so flags read as words. A taken id
 * gets the first free numeric suffix.
 */
export function suggestPinId(
  model: CatalogModel,
  choices: ParamChoices,
  takenIds: ReadonlySet<string>,
): string {
  const words = [model.id];
  for (const param of model.parameters) {
    const value = choices[param.id];
    if (value === undefined || value === "false") continue;
    words.push(value === "true" ? param.id : value);
  }
  return firstFreeSuffixedName(slugify(words.join("-")), "", takenIds);
}

/**
 * The write a complete draft saves as. A create omits an empty nickname; an
 * edit sends `null` to clear it. Only a settings pin sends its base model.
 */
export function buildPinSave(
  target: PinEditorTarget,
  draft: PinEditorDraft & { pinId: string; params: PinParam[] },
): ModelPinSave {
  const nickname = draft.nickname.trim();
  if (target.mode === "create") {
    return {
      mode: "create",
      body: {
        id: draft.pinId.trim(),
        ...(nickname !== "" && { nickname }),
        baseModel: draft.baseModel,
        params: draft.params,
      },
    };
  }
  return {
    mode: "edit",
    id: target.pin.id,
    patch: {
      nickname: nickname === "" ? null : nickname,
      ...(!target.pin.builtIn && { baseModel: draft.baseModel }),
      params: draft.params,
    },
  };
}
