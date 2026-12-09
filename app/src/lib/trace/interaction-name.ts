export type InputKind = "click" | "key" | "submit" | "navigation";

/** What an input landed on, in the words an interaction name is built from. */
export interface InputTarget {
  /** The element's part of the name, e.g. `button Archive` or `link in Efforts list`; null when the input landed on no control. */
  subject: string | null;
  /** The nearest labelled region around an input that has no `subject`. */
  region: string | null;
  /** The control's label as rendered. The name carries it without its numbers, or not at all for a data-carrying role. */
  label: string | null;
}

const MAX_LABEL_LENGTH = 80;

/** Roles a control is named by. */
const CONTROL_ROLES = new Set([
  "button",
  "checkbox",
  "combobox",
  "gridcell",
  "link",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "row",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "textbox",
  "treeitem",
]);

/** Roles whose label is the data they show: they are named by the region around them. */
const DATA_ROLES = new Set(["gridcell", "link", "option", "row", "treeitem"]);

/** Roles whose content is what the user entered or chose, never their label. */
const FIELD_ROLES = new Set(["combobox", "searchbox", "slider", "spinbutton", "textbox"]);

const INPUT_ROLES: Record<string, string> = {
  button: "button",
  checkbox: "checkbox",
  file: "button",
  image: "button",
  number: "spinbutton",
  radio: "radio",
  range: "slider",
  reset: "button",
  search: "searchbox",
  submit: "button",
};

const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "CapsLock", "Control", "Fn", "Meta", "Shift"]);

function isEditingHost(element: Element): boolean {
  const editable = element.getAttribute("contenteditable");
  return editable !== null && editable !== "false";
}

function roleOf(element: Element): string | null {
  const explicit = element.getAttribute("role");
  if (explicit) return explicit;
  switch (element.localName) {
    case "a":
    case "area":
      return element.hasAttribute("href") ? "link" : null;
    case "button":
    case "summary":
      return "button";
    case "input":
      return INPUT_ROLES[(element as HTMLInputElement).type] ?? "textbox";
    case "option":
      return "option";
    case "select":
      return "combobox";
    case "textarea":
      return "textbox";
    case "tr":
      return "row";
    default:
      return isEditingHost(element) ? "textbox" : null;
  }
}

function labelText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  // Bounded before the scan: a row or a region heading can hold a page of text.
  const text = raw
    .slice(0, MAX_LABEL_LENGTH * 4)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LABEL_LENGTH);
  return text || null;
}

function ariaLabelOf(element: Element): string | null {
  const label = labelText(element.getAttribute("aria-label"));
  if (label) return label;
  const labelledBy = element.getAttribute("aria-labelledby");
  if (!labelledBy) return null;
  const { ownerDocument } = element;
  return labelText(
    labelledBy
      .split(/\s+/)
      .map((id) => ownerDocument.getElementById(id)?.textContent ?? "")
      .join(" "),
  );
}

function labelOf(element: Element, role: string | null): string | null {
  const labelledByContent = role !== null && CONTROL_ROLES.has(role) && !FIELD_ROLES.has(role);
  return (
    ariaLabelOf(element) ??
    labelText((element as Partial<HTMLInputElement>).labels?.[0]?.textContent) ??
    (labelledByContent ? labelText(element.textContent) : null) ??
    labelText(element.getAttribute("placeholder")) ??
    labelText(element.getAttribute("title"))
  );
}

/**
 * A label as a name carries it, without its numbers: a count or an ordinal
 * changes while the control stays the same.
 */
function staticLabel(label: string | null): string | null {
  if (!label) return null;
  const text = label
    .replace(/\d+(?:[.,:]\d+)*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text || null;
}

/** The static label of the nearest labelled element from `start` outward, passing over data-carrying ones. */
function labelledRegion(start: Element | null): string | null {
  for (let element = start; element; element = element.parentElement) {
    const role = roleOf(element);
    if (role !== null && DATA_ROLES.has(role)) continue;
    const label = staticLabel(ariaLabelOf(element));
    if (label) return label;
  }
  return null;
}

function describeControl(control: Element, role: string): InputTarget {
  const label = labelOf(control, role);
  const named = DATA_ROLES.has(role) ? labelledRegion(control.parentElement) : staticLabel(label);
  const joiner = DATA_ROLES.has(role) ? " in " : " ";
  return { subject: named ? `${role}${joiner}${named}` : role, region: null, label };
}

/**
 * Describe the control an input on `target` reached: the nearest element,
 * from `target` outward, that carries `data-trace-name` or a control role.
 */
export function describeTarget(target: Element): InputTarget {
  for (let element: Element | null = target; element; element = element.parentElement) {
    const role = roleOf(element);
    const override = element.getAttribute("data-trace-name");
    if (override) return { subject: override, region: null, label: labelOf(element, role) };
    if (role !== null && CONTROL_ROLES.has(role)) return describeControl(element, role);
    const labelled = element.localName === "label" ? (element as HTMLLabelElement).control : null;
    if (labelled) return describeTarget(labelled);
  }
  return { subject: null, region: labelledRegion(target), label: null };
}

/**
 * How a key press is named, or null for a key that is no input of its own.
 * A typed character is `character`, whatever it is; a named key or a
 * shortcut keeps its name, e.g. `Enter`, `Shift+Tab`, `Meta+k`.
 */
export function keyName(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const shortcut = event.ctrlKey || event.metaKey || event.altKey;
  if (event.key.length === 1 && !shortcut) return "character";
  const modifiers = [
    event.ctrlKey && "Control",
    event.altKey && "Alt",
    event.metaKey && "Meta",
    event.shiftKey && "Shift",
  ].filter(Boolean);
  return [...modifiers, event.key].join("+");
}

/**
 * An interaction's name: route pattern, then what the input was and what it
 * landed on, e.g. `/projects/:projectId · button Archive`,
 * `/chat · key Enter · textbox Message`, `/ · click in Efforts list`.
 * `key` is the `keyName` of a `key` input.
 */
export function interactionName(
  route: string,
  input: InputKind,
  target: InputTarget | null,
  key?: string,
): string {
  const action = input === "key" ? `key ${key}` : input;
  if (target?.subject) {
    return input === "click"
      ? `${route} · ${target.subject}`
      : `${route} · ${action} · ${target.subject}`;
  }
  return target?.region ? `${route} · ${action} in ${target.region}` : `${route} · ${action}`;
}
