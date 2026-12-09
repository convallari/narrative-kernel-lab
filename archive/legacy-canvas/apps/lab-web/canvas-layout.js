// Deterministic layered layout. Cycles share a layer instead of blocking editing.
function layers(ids, edges) {
  const adjacency = new Map(ids.map(id => [id, []]));
  for (const [a, b] of edges) if (a !== b && adjacency.has(a) && adjacency.has(b)) adjacency.get(a).push(b);
  let clock = 0;
  const index = new Map(), low = new Map(), stack = [], active = new Set(), components = [];
  function visit(id) {
    index.set(id, clock); low.set(id, clock++); stack.push(id); active.add(id);
    for (const next of adjacency.get(id)) {
      if (!index.has(next)) { visit(next); low.set(id, Math.min(low.get(id), low.get(next))); }
      else if (active.has(next)) low.set(id, Math.min(low.get(id), index.get(next)));
    }
    if (low.get(id) === index.get(id)) {
      const group = []; let item;
      do { item = stack.pop(); active.delete(item); group.push(item); } while (item !== id);
      components.push(group);
    }
  }
  for (const id of ids) if (!index.has(id)) visit(id);
  const owner = new Map(); components.forEach((c, i) => c.forEach(id => owner.set(id, i)));
  const incoming = components.map(() => new Set()), outgoing = components.map(() => new Set()), rank = components.map(() => 0);
  for (const [a, list] of adjacency) for (const b of list) if (owner.get(a) !== owner.get(b)) {
    incoming[owner.get(b)].add(owner.get(a)); outgoing[owner.get(a)].add(owner.get(b));
  }
  const degree = incoming.map(s => s.size), queue = degree.flatMap((v, i) => v ? [] : [i]);
  for (let i = 0; i < queue.length; i++) for (const next of outgoing[queue[i]]) {
    rank[next] = Math.max(rank[next], rank[queue[i]] + 1);
    if (--degree[next] === 0) queue.push(next);
  }
  const columns = [];
  for (const id of ids) (columns[rank[owner.get(id)]] ??= []).push(id);
  // Alternating barycentric sweeps reduce crossings without changing dependency layers.
  for (let pass = 0; pass < 4; pass++) {
    const positions = new Map(columns.flatMap(c => c.map((id, i) => [id, i])));
    for (const column of (pass % 2 ? [...columns].reverse() : columns)) {
      const scores = new Map(column.map(id => {
        const neighbors = edges.filter(([a, b]) => pass % 2 ? a === id : b === id).map(([a, b]) => pass % 2 ? b : a).filter(n => positions.has(n));
        return [id, neighbors.length ? neighbors.reduce((sum, n) => sum + positions.get(n), 0) / neighbors.length : positions.get(id)];
      }));
      column.sort((a, b) => scores.get(a) - scores.get(b) || ids.indexOf(a) - ids.indexOf(b));
      column.forEach((id, i) => positions.set(id, i));
    }
  }
  return columns;
}

export function arrangeCanvas(graph) {
  const result = new Map();
  if (!graph.nodes.length) return result;
  const key = n => n.scope === 'system' ? 'system' : 'npc:' + n.npc;
  const groups = new Map();
  for (const n of graph.nodes) { if (!groups.has(key(n))) groups.set(key(n), []); groups.get(key(n)).push(n); }
  const nodeMap = new Map(graph.nodes.map(n => [n.id, n])), boxes = new Map();
  for (const [name, nodes] of groups) {
    const ids = new Set(nodes.map(n => n.id));
    const edges = graph.edges.filter(e => ids.has(e.from) && ids.has(e.to)).map(e => [e.from, e.to]);
    // External replies arrive at system output after the system's routing modules.
    for (const output of nodes.filter(n => n.type === 'output')) {
      if (graph.edges.some(e => e.to === output.id && !ids.has(e.from)))
        for (const n of nodes.filter(n => n.type !== 'output')) edges.push([n.id, output.id]);
    }
    const columns = layers([...ids], edges), local = new Map();
    columns.forEach((col, x) => col.forEach((id, y) => local.set(id, { x: 20 + x * 330, y: 60 + y * 250 })));
    boxes.set(name, { local, width: Math.max(460, columns.length * 330), height: 60 + Math.max(...columns.map(c => c.length)) * 250 });
  }
  const outerEdges = graph.edges.filter(e => nodeMap.has(e.from) && nodeMap.has(e.to)).map(e => [key(nodeMap.get(e.from)), key(nodeMap.get(e.to))]);
  const columns = layers([...groups.keys()], outerEdges);
  let x = 50;
  for (const column of columns) {
    let y = 40, width = 0;
    for (const name of column) {
      const box = boxes.get(name);
      for (const [id, p] of box.local) result.set(id, { x: x + p.x, y: y + p.y });
      y += box.height + 110; width = Math.max(width, box.width);
    }
    x += width + 180;
  }
  return result;
}
