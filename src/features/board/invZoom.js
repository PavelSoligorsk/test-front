// Экранный размер ручек и обводок. Переменная живёт на выделенных узлах,
// а не на предке всего холста: иначе каждый тик зума пересчитывает стили дерева.
const nodes = new Map();

let zoomText = '1';
let paintedText = '';
let paintedIds = [];
let paintedGroup = null;
let dirty = true;

function sameIds(a, b) {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function selectedNow(id) {
  for (let index = 0; index < paintedIds.length; index += 1) {
    if (paintedIds[index] === id) return true;
  }
  return false;
}

export function registerObjectNode(id, node) {
  if (!node) return;
  nodes.set(id, node);
  // Новый узел (например, вышедший из отсечения) не должен попасть под ранний выход.
  dirty = true;
  if (selectedNow(id)) node.style.setProperty('--inv-zoom', zoomText);
}

export function unregisterObjectNode(id) {
  const node = nodes.get(id);
  if (node) node.style.removeProperty('--inv-zoom');
  nodes.delete(id);
  dirty = true;
}

/** ids — текущее выделение, group — рамка группы, когда она показана. */
export function paintInvZoom(zoom, ids, group) {
  const text = String(1 / (zoom || 1));
  zoomText = text;
  const next = ids || [];
  if (!dirty && text === paintedText && sameIds(paintedIds, next) && group === paintedGroup) return;
  for (let index = 0; index < paintedIds.length; index += 1) {
    const id = paintedIds[index];
    if (!next.includes(id)) nodes.get(id)?.style.removeProperty('--inv-zoom');
  }
  for (let index = 0; index < next.length; index += 1) {
    nodes.get(next[index])?.style.setProperty('--inv-zoom', text);
  }
  if (paintedGroup && paintedGroup !== group) paintedGroup.style.removeProperty('--inv-zoom');
  if (group) group.style.setProperty('--inv-zoom', text);
  paintedText = text;
  paintedIds = next.slice();
  paintedGroup = group || null;
  dirty = false;
}
