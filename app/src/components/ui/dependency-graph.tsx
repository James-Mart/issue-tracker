const PORT = 12;
const COL_GAP = 120;
const ROW_GAP = 64;
const PAD_X = 24;
const PAD_Y = 16;
const LABEL_H = 20;
const LABEL_W = 112;

/** Minimum node payload the layered layout requires. */
export type GraphNode = { id: string };

/** Minimum edge payload the layered layout requires. */
export type GraphEdge = { from: string; to: string };

export type GraphModel<N extends GraphNode, E extends GraphEdge> = {
  nodes: N[];
  edges: E[];
};

export type PlacedNode<N extends GraphNode> = N & { x: number; y: number };

export type GraphLayout<N extends GraphNode, E extends GraphEdge> = {
  nodes: PlacedNode<N>[];
  edges: Array<E & { x1: number; y1: number; x2: number; y2: number }>;
  width: number;
  height: number;
};

/** Optional metrics and layering filter. Omitted fields keep the rail defaults. */
export type GraphLayoutOptions<E extends GraphEdge = GraphEdge> = {
  /** Edges that assign layers. Default: every edge. Back-edges should be omitted. */
  layeringEdges?: (edge: E) => boolean;
  colGap?: number;
  rowGap?: number;
  labelW?: number;
  labelH?: number;
  padX?: number;
  padY?: number;
  /** Extra left inset reserved for side arcs (loop gutters). */
  gutterLeft?: number;
  /** Card/node box height. When set, `y` is the vertical center of that box. */
  nodeHeight?: number;
};

/** Longest-path layer index per id. Callers that omit back-edges keep a DAG. */
export function assignLayers(
  nodeIds: string[],
  edges: GraphEdge[],
): Map<string, number> {
  const idSet = new Set(nodeIds);
  const preds = new Map<string, string[]>();
  for (const id of nodeIds) preds.set(id, []);
  for (const edge of edges) {
    if (!idSet.has(edge.from) || !idSet.has(edge.to)) continue;
    preds.get(edge.to)!.push(edge.from);
  }

  const layer = new Map<string, number>();
  const visiting = new Set<string>();

  function depth(id: string): number {
    const cached = layer.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    const parents = preds.get(id) ?? [];
    const value =
      parents.length === 0 ? 0 : 1 + Math.max(...parents.map(depth));
    visiting.delete(id);
    layer.set(id, value);
    return value;
  }

  for (const id of nodeIds) depth(id);
  return layer;
}

/** Layered top-down DAG layout: prerequisites above dependents. */
export function layoutDepGraph<N extends GraphNode, E extends GraphEdge>(
  model: GraphModel<N, E>,
  options?: GraphLayoutOptions<E>,
): GraphLayout<N, E> {
  const colGap = options?.colGap ?? COL_GAP;
  const rowGap = options?.rowGap ?? ROW_GAP;
  const labelW = options?.labelW ?? LABEL_W;
  const labelH = options?.labelH ?? LABEL_H;
  const padX = options?.padX ?? PAD_X;
  const padY = options?.padY ?? PAD_Y;
  const gutterLeft = options?.gutterLeft ?? 0;
  const nodeHeight = options?.nodeHeight ?? PORT + labelH + 4;
  const anchorY =
    options?.nodeHeight != null ? options.nodeHeight / 2 : PORT / 2;

  const nodeIds = model.nodes.map((n) => n.id);
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const layering = options?.layeringEdges
    ? model.edges.filter(options.layeringEdges)
    : model.edges;
  const layers = assignLayers(nodeIds, layering);

  const rows = new Map<number, string[]>();
  for (const id of nodeIds) {
    const row = layers.get(id) ?? 0;
    const list = rows.get(row) ?? [];
    list.push(id);
    rows.set(row, list);
  }
  for (const list of rows.values()) {
    list.sort((a, b) => a.localeCompare(b));
  }

  const maxRow = Math.max(0, ...rows.keys());
  const maxCols = Math.max(1, ...[...rows.values()].map((r) => r.length));

  const positions = new Map<string, { x: number; y: number }>();
  for (let row = 0; row <= maxRow; row++) {
    const ids = rows.get(row) ?? [];
    const blockWidth = Math.max(0, ids.length - 1) * colGap;
    const startX =
      padX + gutterLeft + labelW / 2 + ((maxCols - 1) * colGap - blockWidth) / 2;
    ids.forEach((id, col) => {
      positions.set(id, {
        x: startX + col * colGap,
        y: padY + anchorY + row * rowGap,
      });
    });
  }

  const placed: PlacedNode<N>[] = nodeIds.flatMap((id) => {
    const node = byId.get(id);
    const pos = positions.get(id);
    if (!node || !pos) return [];
    return [{ ...node, ...pos }];
  });

  const idSet = new Set(nodeIds);
  const edges = model.edges.flatMap((edge) => {
    if (!idSet.has(edge.from) || !idSet.has(edge.to)) return [];
    const a = positions.get(edge.from);
    const b = positions.get(edge.to);
    if (!a || !b) return [];
    return [{ ...edge, x1: a.x, y1: a.y, x2: b.x, y2: b.y }];
  });

  const width = padX * 2 + gutterLeft + labelW + Math.max(0, maxCols - 1) * colGap;
  const height = padY * 2 + nodeHeight + Math.max(0, maxRow) * rowGap;

  return { nodes: placed, edges, width, height };
}
