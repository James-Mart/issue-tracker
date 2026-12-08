// @vitest-environment happy-dom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ModelPinsView, PinView } from "@server/services/model-pins"
import { NEW_CONVERSATION_DEFAULT_PROJECT_ID } from "../lib/create-conversation-defaults"
import { useAgentsUiStore } from "../store/use-agents-ui-store"
import { COMPOSER_TEST_PIN } from "../lib/pin-test-fixtures"
import { CreateConversationDialog } from "./create-conversation-dialog"

const { catalog, mutate } = vi.hoisted(() => ({
  catalog: {
    issuesLoading: false,
    pinsLoading: false,
    issues: [] as Array<Record<string, unknown>>,
    pins: [] as PinView[],
  },
  mutate: vi.fn(),
}))

vi.mock("@/features/app-settings/api/queries", () => ({
  useModelPinsQuery: () => ({
    data: {
      pins: catalog.pins,
      retired: [],
      catalogFetchedAt: null,
    } satisfies ModelPinsView,
    isLoading: catalog.pinsLoading,
  }),
}))

vi.mock("../api/mutations", () => ({
  useCreateConversation: () => ({
    mutate,
    isPending: false,
  }),
}))

vi.mock("@/features/issues/api/queries", () => ({
  useIssuesQuery: () => ({
    data: { issues: catalog.issues },
    isLoading: catalog.issuesLoading,
  }),
}))

vi.mock("react-router-dom", () => ({
  useNavigate: () => () => {},
}))

function project(id: string, workspace?: string) {
  return {
    id,
    kind: "project",
    title: id,
    order: 0,
    ...(workspace !== undefined ? { workspace } : {}),
  }
}

function readyDefaults() {
  catalog.issuesLoading = false
  catalog.pinsLoading = false
  catalog.issues = [project(NEW_CONVERSATION_DEFAULT_PROJECT_ID, "/ws")]
  catalog.pins = [COMPOSER_TEST_PIN]
}

function mount(): { container: HTMLDivElement; root: Root } {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(<CreateConversationDialog />)
  })
  return { container, root }
}

function openDialog() {
  act(() => {
    useAgentsUiStore.getState().openCreateDialog()
  })
}

describe("CreateConversationDialog focus", () => {
  let container: HTMLDivElement | undefined
  let root: Root | undefined

  beforeEach(() => {
    readyDefaults()
    mutate.mockReset()
    useAgentsUiStore.setState({ createDialogOpen: false })
  })

  afterEach(() => {
    if (root) act(() => root!.unmount())
    container?.remove()
    container = undefined
    root = undefined
    document.body.innerHTML = ""
    useAgentsUiStore.setState({ createDialogOpen: false })
  })

  it("focuses the title once both catalogs are known and both defaults are set", () => {
    catalog.issuesLoading = true
    catalog.pinsLoading = true
    ;({ container, root } = mount())
    openDialog()

    expect(document.activeElement?.id).not.toBe("conversation-title")

    catalog.issuesLoading = false
    catalog.pinsLoading = false
    act(() => {
      root!.render(<CreateConversationDialog />)
    })

    expect(document.activeElement?.id).toBe("conversation-title")
  })
})
