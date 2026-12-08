import { dedupeIds } from "./dedupe";

// Six shades are defined as --g0..--g5 in styles.css. Groups beyond the sixth
// recycle them, so the ramp never runs out however many groups a project has.
export const GROUP_SHADES = 6;

// Group ids are plain strings that are only ever compared with each other, so
// uniqueness is the only property that matters. A monotonic counter keeps two
// groups created in the same millisecond apart.
let seq = 0;
const newGroupId = () => `g${Date.now().toString(36)}${(seq += 1)}`;

// Smallest shade index that no group in `list` already uses.
function freeShade(list) {
  const used = new Set(list.map((g) => g.color));
  for (let i = 0; i < GROUP_SHADES; i++) if (!used.has(i)) return i;
  return list.length % GROUP_SHADES;
}

// Rebuild a group list read from Firestore — or hand-edited — so a missing
// field, a stale segment id or a duplicate id can never break the UI.
export function normalizeGroups(list, validIds) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seenIds = new Set();
  for (const g of list) {
    if (!g || typeof g !== "object") continue;
    const id = typeof g.id === "string" && g.id ? g.id : newGroupId();
    if (seenIds.has(id)) continue;
    // A group whose segments have all been deleted carries no information.
    const segs = dedupeIds(
      (Array.isArray(g.segs) ? g.segs : []).filter((x) => validIds.has(x))
    );
    if (!segs.length) continue;
    seenIds.add(id);
    const color = Number.isInteger(g.color) && g.color >= 0 && g.color < GROUP_SHADES
      ? g.color
      : 0;
    out.push({
      id,
      name:
        typeof g.name === "string" && g.name.trim()
          ? g.name.trim().slice(0, 60)
          : "Group",
      color,
      segs,
    });
  }
  // Two groups must never share a shade, or they become indistinguishable.
  const used = new Set();
  for (const g of out) {
    let c = g.color;
    // Stop once every shade is taken. Past that there is nowhere to walk to and
    // the loop would spin forever — which is what a project with more than
    // GROUP_SHADES groups used to do, hanging the tab on load.
    while (used.size < GROUP_SHADES && used.has(c)) c = (c + 1) % GROUP_SHADES;
    g.color = c;
    used.add(c);
  }
  return out;
}

// segment id -> index into `groups`. Built once per render by the caller.
export function segmentGroupMap(groups) {
  const m = new Map();
  groups.forEach((g, gi) => g.segs.forEach((sid) => m.set(sid, gi)));
  return m;
}

// The ids of a selection, in list order, when they are a run of segments that
// follow each other — which is what makes a group a block that can be moved as
// one. Returns null when the selection is smaller than two, or is scattered,
// so callers get one value to test instead of two conditions.
export function contiguousSelection(orderIds, selected) {
  const ids = orderIds.filter((x) => selected.has(x));
  if (ids.length < 2) return null;
  const first = orderIds.indexOf(ids[0]);
  const last = orderIds.indexOf(ids[ids.length - 1]);
  return last - first === ids.length - 1 ? ids : null;
}

// segment id -> its position in `order`, in one pass. `order.indexOf` is linear
// per call, so using it inside a loop or a sort comparator makes the whole
// reorder quadratic; build the map once instead.
export function positionMap(order) {
  const m = new Map();
  order.forEach((sid, i) => m.set(sid, i));
  return m;
}

// Insert `items` into `arr` at `at`, in order. Not `splice(at, 0, ...items)`:
// spreading into a call passes one argument per item and overflows the engine's
// argument limit on a big block. Slicing keeps each call small.
function spliceInsert(arr, at, items) {
  const CHUNK = 4096;
  let pos = at;
  for (let i = 0; i < items.length; i += CHUNK) {
    const part = items.slice(i, i + CHUNK);
    arr.splice(pos, 0, ...part);
    pos += part.length;
  }
  return arr;
}

// Put a block of ids back into `order` so it sits at `anchorId`: before that row
// when the drag came from above the anchor, after it when from below — the same
// rule a single-row drag follows. Returns `order` itself when the move is a
// no-op, so the caller can skip the commit.
export function moveBlock(order, moving, anchorId) {
  if (!moving.length) return order;
  // Position of every id, built once: the sort below and the two lookups that
  // follow all need it, and indexOf over a long order is linear each time.
  const pos = positionMap(order);
  // The block travels in list order, not in whatever order the caller listed it.
  // A group edited by hand in Firestore can have `segs` out of sequence, and
  // splicing it in verbatim would carry the group around internally scrambled.
  // Ids that are not in the order are dropped rather than spliced in.
  const block = dedupeIds(moving)
    .filter((sid) => pos.has(sid))
    .sort((a, b) => pos.get(a) - pos.get(b));
  if (!block.length) return order;
  const taken = new Set(block);
  // Dropped on one of the block's own members: nothing to decide.
  if (taken.has(anchorId)) return order;
  const fromIdx = pos.get(block[0]);
  const anchorIdx = pos.get(anchorId);
  if (anchorIdx === undefined) return order;
  const rest = order.filter((sid) => !taken.has(sid));
  const anchor = rest.indexOf(anchorId);
  const insertAt = anchorIdx > fromIdx ? anchor + 1 : anchor;
  return [...rest.slice(0, insertAt), ...block, ...rest.slice(insertAt)];
}

// A segment may belong to only one group, so pulling a set of ids out of the
// existing groups first is what makes "group these rows" idempotent: regrouping
// a selection that is already grouped simply rebuilds that group.
export function pullFromGroups(groups, ids) {
  const picked = new Set(ids);
  return groups
    .map((g) => ({ ...g, segs: g.segs.filter((x) => !picked.has(x)) }))
    .filter((g) => g.segs.length);
}

// Move a set of segments into an existing group. They leave whatever group they
// were in — a segment belongs to only one group — which may empty that group out
// and dissolve it. Returns the original reference when there is nothing to do.
//
// `order` must be the order the segments have *after* the move that brought them
// here, not the order they came from: the group is re-sorted by that order so
// its members stay a run it occupies in the list. That run is the invariant
// moveBlock relies on to carry the whole group around later, and it is what a
// drag can break — a row dropped at the *start* or *middle* of a group would
// otherwise leave `segs` out of list order.
export function mergeIntoGroup(groups, gid, ids, order) {
  if (!ids.length || !groups.some((g) => g.id === gid)) return groups;
  const picked = new Set(ids);
  const pos = positionMap(order);
  // Lookups rather than `order.indexOf`, which the sort below runs per pair.
  const at = (sid) => pos.get(sid) ?? Number.MAX_SAFE_INTEGER;
  return groups
    .map((g) => {
      if (g.id === gid) {
        const segs = dedupeIds([...g.segs.filter((x) => !picked.has(x)), ...ids]);
        return { ...g, segs: segs.sort((a, b) => at(a) - at(b)) };
      }
      return { ...g, segs: g.segs.filter((x) => !picked.has(x)) };
    })
    .filter((g) => g.segs.length);
}

export function createGroup(groups, name, ids) {
  const rest = pullFromGroups(groups, ids);
  return [...rest, { id: newGroupId(), name, color: freeShade(rest), segs: ids }];
}

export function renameGroup(groups, id, name) {
  const trimmed = name.trim().slice(0, 60);
  if (!trimmed) return groups;
  return groups.map((g) => (g.id === id ? { ...g, name: trimmed } : g));
}

// Step to the next shade that no other group is using, so cycling never lands
// two groups on the same colour.
export function recolorGroup(groups, id) {
  const others = new Set(groups.filter((g) => g.id !== id).map((g) => g.color));
  return groups.map((g) => {
    if (g.id !== id) return g;
    let c = (g.color + 1) % GROUP_SHADES;
    // Same guard as normalizeGroups: past GROUP_SHADES groups there is no free
    // shade to step to, and searching for one would spin forever.
    while (others.size < GROUP_SHADES && others.has(c)) c = (c + 1) % GROUP_SHADES;
    return { ...g, color: c };
  });
}

export function dissolveGroup(groups, id) {
  return groups.filter((g) => g.id !== id);
}

// Release segment(s) from their group(s): the released segments leave the
// group and land immediately after it — after its last remaining member, or
// at the group's old spot when the whole group is released. Survivors keep
// their order; released segments keep the relative order they had in `order`.
// Returns `{ groups, order }`, with the original references when nothing was
// grouped, so callers can skip the commit.
export function releaseSegments(groups, order, ids) {
  const picked = new Set(ids);
  const affected = groups.filter((g) => g.segs.some((sid) => picked.has(sid)));
  if (!affected.length) return { groups, order };
  const released = order.filter((sid) => picked.has(sid));
  const nextOrder = order.filter((sid) => !picked.has(sid));
  const nextGroups = groups
    .map((g) => ({ ...g, segs: g.segs.filter((x) => !picked.has(x)) }))
    .filter((g) => g.segs.length);
  const out = [...nextOrder];
  // Positions before any block is put back. Inserting only shifts what comes
  // *after* the insert point, so a survivor's rank among the survivors never
  // changes and these stay valid for every group below — one map for the whole
  // loop instead of a scan per survivor.
  const before = positionMap(nextOrder);
  const inOrder = positionMap(order);
  for (const g of affected) {
    const survivors = g.segs.filter((sid) => !picked.has(sid));
    const member = new Set(g.segs);
    // `released` is already in list order, so intersecting keeps the block
    // ordered without sorting. A Set, because `g.segs.includes` is linear in
    // the group for every id released.
    const block = released.filter((sid) => member.has(sid));
    let anchor;
    if (survivors.length) {
      // Insert the block after the survivor sitting furthest down the list.
      let best = null;
      let bestAt = -1;
      for (const sid of survivors) {
        const at = before.get(sid);
        if (at !== undefined && at > bestAt) {
          bestAt = at;
          best = sid;
        }
      }
      anchor = best;
    } else {
      // The whole group was released: place the block where the group used to
      // start — after whatever un-released segment preceded it. Ids no longer in
      // the order are skipped rather than read as position zero.
      let first = Infinity;
      for (const sid of g.segs) {
        const p = inOrder.get(sid);
        if (p !== undefined && p < first) first = p;
      }
      let j = first === Infinity ? -1 : first - 1;
      while (j >= 0 && picked.has(order[j])) j -= 1;
      anchor = j === -1 ? null : order[j];
    }
    if (anchor == null) spliceInsert(out, 0, block);
    else spliceInsert(out, out.indexOf(anchor) + 1, block);
  }
  return { groups: nextGroups, order: out };
}