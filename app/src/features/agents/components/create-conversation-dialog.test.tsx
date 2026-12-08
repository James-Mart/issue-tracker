// @vitest-environment happy-dom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ModelPinsView, PinView } from "@server/services/model-pins"
import { NEW_CONVERSATION_DEFAULT_PROJECT_ID } from "../lib/create-conversation-defaults"
import { useAgentsUiStore } from "../store/use-agents-ui-store"
import { COMPOSER_TEST_PIN } from "../lib/pin-test-fixtures"
import { CreateConversationDialog } from "./create-conversation-dialog"

const { dialogQueries, mutate } = vi.hoisted(() => ({
  dialogQueries: {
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
      pins: dialogQueries.pins,
      retired: [],
      catalogFetchedAt: null,
    } satisfies ModelPinsView,
    isLoading: dialogQueries.pinsLoading,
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
    data: { issues: dialogQueries.issues },
    isLoading: dialogQueries.issuesLoading,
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
  dialogQueries.issuesLoading = false
  dialogQueries.pinsLoading = false
  dialogQueries.issues = [project(NEW_CONVERSATION_DEFAULT_PROJECT_ID, "/ws")]
  dialogQueries.pins = [COMPOSER_TEST_PIN]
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

  it("focuses the title once projects and pins are loaded and both defaults are set", () => {
    dialogQueries.issuesLoading = true
    dialogQueries.pinsLoading = true
    ;({ container, root } = mount())
    openDialog()

    expect(document.activeElement?.id).not.toBe("conversation-title")

    dialogQueries.issuesLoading = false
    dialogQueries.pinsLoading = false
    act(() => {
      root!.render(<CreateConversationDialog />)
    })

    expect(document.activeElement?.id).toBe("conversation-title")
  })
})
