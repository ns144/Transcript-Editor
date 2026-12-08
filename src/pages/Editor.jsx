import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { doc, getDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { ref, getDownloadURL } from "firebase/storage";
import {
  DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors,
} from "@dnd-kit/core";
import {
  SortableContext, verticalListSortingStrategy, sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { db, storage } from "../firebase";
import { useAuth } from "../auth";
import { fmt, fmtPremiere, buildRanges } from "../lib/util";
import { dedupeIds } from "../lib/dedupe";
import {
  GROUP_SHADES, normalizeGroups, segmentGroupMap, contiguousSelection, moveBlock, positionMap,
  mergeIntoGroup, createGroup, renameGroup, recolorGroup, dissolveGroup, releaseSegments,
} from "../lib/groups";
import { usePreview } from "../lib/usePreview";
import useEditLock from "../lib/useEditLock";
import SegmentRow from "../components/SegmentRow";
import GroupHeader from "../components/GroupHeader";
import Icon from "../components/Icon";
import ThemeToggle from "../components/ThemeToggle";

const PAGE_SIZE = 100;
// A group header is dragged and dropped under its own id rather than any
// segment's, which is how a drag knows it is carrying a whole group.
const GROUP_PREFIX = "group:";
// How long a drag has to rest on a collapsed group's header before it opens.
const EXPAND_DELAY_MS = 1000;

export default function Editor() {
  const { id } = useParams();
  const { user } = useAuth();
  // Only the holder of the edit lock may change anything; everybody else gets
  // a read-only view of the same live data.
  const { mine, busy: lockBusy, error: lockError, holder, takeOver } = useEditLock(id, user?.uid, user?.email);
  const videoRef = useRef(null);
  const savedRef = useRef(null); // last order known to be in Firestore
  const savedDisabledRef = useRef(null); // last disabled set known to be in Firestore
  const savedGroupsRef = useRef(null); // last group list known to be in Firestore

  // Publish the header bar's height as --bar-h so the sticky player can sit
  // below it. The bar's height changes when buttons appear/wrap, so track it
  // with a ResizeObserver instead of hardcoding an offset.
  const barObs = useRef(null);
  const setBarRef = (el) => {
    barObs.current?.disconnect();
    if (!el) return;
    const update = () =>
      document.documentElement.style.setProperty("--bar-h", `${el.offsetHeight}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    barObs.current = ro;
  };

  const [error, setError] = useState("");
  const [proj, setProj] = useState(null);
  const [segs, setSegs] = useState([]);
  const [speakerNames, setSpeakerNames] = useState({});
  const [videoUrl, setVideoUrl] = useState("");
  const [order, setOrder] = useState([]);
  // Groups are saved with the project; which ones are collapsed is not — like
  // showDeleted, it is a view preference that resets with the page.
  const [groups, setGroups] = useState([]);
  const [collapsed, setCollapsed] = useState(new Set());
  const [history, setHistory] = useState([]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [save, setSave] = useState("saved");
  const [showDeleted, setShowDeleted] = useState(false);
  const [disabled, setDisabled] = useState(new Set());
  const [selected, setSelected] = useState(new Set());

  // segment id -> its position in `order`, so the group helpers below look a
  // position up instead of scanning for it. Rebuilt only when the order moves.
  const posOf = useMemo(() => positionMap(order), [order]);

  // ---- load project, transcript and video URL ----
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const pSnap = await getDoc(doc(db, "projects", id));
        if (!pSnap.exists()) throw new Error("Project not found.");
        const p = pSnap.data();
        const tSnap = await getDoc(doc(db, "projects", id, "transcript", "main"));
        const t = tSnap.data();
        const url = await getDownloadURL(ref(storage, p.videoPath));
        if (!alive) return;
        const valid = new Set(t.segments.map((s) => s.id));
        // Defensive: a drag bug in an earlier version could store duplicate
        // ids in `edit`/`disabled`. Collapse them here (keeping the first) so
        // the UI never renders two rows with the same React key.
        const initial = dedupeIds((p.edit ?? t.segments.map((s) => s.id)).filter((x) => valid.has(x)));
        savedRef.current = initial;
        const savedDisabled = new Set(dedupeIds((p.disabled ?? []).filter((x) => valid.has(x))));
        savedDisabledRef.current = savedDisabled;
        setDisabled(savedDisabled);
        const savedGroups = normalizeGroups(p.groups, valid);
        savedGroupsRef.current = savedGroups;
        setGroups(savedGroups);
        setProj(p);
        setSegs(t.segments);
        setSpeakerNames(Object.fromEntries((t.speakers || []).map((s) => [s.id, s.name || s.label])));
        setVideoUrl(url);
        setOrder(initial);
      } catch (e) {
        if (alive) setError(e.message || String(e));
      }
    })();
    return () => { alive = false; };
  }, [id]);

  // ---- autosave (debounced) ----
  useEffect(() => {
    // Without the lock the write would be rejected anyway — don't pretend.
    if (!proj || !mine) return;
    const s = savedRef.current;
    if (order === s && disabled === savedDisabledRef.current && groups === savedGroupsRef.current) return;
    setSave("saving");
    const t = setTimeout(async () => {
      try {
        await updateDoc(doc(db, "projects", id), {
          edit: order,
          disabled: [...disabled],
          groups: groups.map((g) => ({ id: g.id, name: g.name, color: g.color, segs: g.segs })),
          keptCount: order.filter((x) => !disabled.has(x)).length,
          updatedAt: serverTimestamp(),
        });
        savedRef.current = order;
        savedDisabledRef.current = disabled;
        savedGroupsRef.current = groups;
        setSave("saved");
      } catch {
        setSave("error");
      }
    }, 800);
    return () => clearTimeout(t);
  }, [order, disabled, groups, proj, id, mine]);

  // ---- edit operations ----
  // History snapshots both halves of an edit: undo has to be able to put back
  // a grouping as well as a reorder, and the two are edited independently.
  const pushHistory = () => setHistory((h) => [...h.slice(-49), { order, groups }]);
  const commit = (next) => {
    pushHistory();
    setOrder(next);
  };
  const commitGroups = (next) => {
    pushHistory();
    setGroups(next);
  };
  // An edit that touches both halves at once (releasing a segment moves it
  // out of its group *and* reorders the list) needs a single history entry,
  // or undo would restore one half against the other.
  const commitBoth = (nextOrder, nextGroups) => {
    pushHistory();
    setOrder(nextOrder);
    setGroups(nextGroups);
  };
  const undo = () => {
    if (!history.length) return;
    const last = history[history.length - 1];
    setOrder(last.order);
    setGroups(last.groups);
    setHistory((h) => h.slice(0, -1));
  };
  const remove = (sid) => commit(order.filter((x) => x !== sid));
  const editTime = (sid, start, end) => {
    if (!mine) return; // read-only: no writes at all
    // The updated list is computed inside the updater: reading `segs` here
    // would use the state from before this edit (a stale closure).
    setSegs((prev) => {
      const updated = prev.map((s, i) => (i === sid ? { ...s, start, end } : s));
      updateDoc(doc(db, "projects", id, "transcript", "main"), {
        "segments": updated,
      }).catch(() => {});
      return updated;
    });
  };
  const toggleDisabled = (sid) => {
    setDisabled((prev) => {
      const next = new Set(prev);
      if (next.has(sid)) next.delete(sid);
      else next.add(sid);
      return next;
    });
  };
  // segment id -> its index in `segs`, the transcript's original order. Used
  // per row `restore` walks past, where a findIndex each time was quadratic.
  const segOrigin = useMemo(() => new Map(segs.map((s, i) => [s.id, i])), [segs]);
  const restore = (sid) => {
    // Insert by original position: `order` may have been dragged into any
    // order, so comparing ids with `>` would put the segment back in the
    // wrong place. Fall back to the end if the original order is unknown.
    const originalIdx = segOrigin.get(sid);
    let at = -1;
    if (originalIdx !== undefined) {
      for (let i = 0; i < order.length; i++) {
        const pos = segOrigin.get(order[i]);
        if (pos !== undefined && pos > originalIdx) { at = i; break; }
      }
    }
    const next = [...order];
    next.splice(at === -1 ? order.length : at, 0, sid);
    commit(next);
  };
  const move = (sid) => {
    const cur = order.indexOf(sid);
    const v = window.prompt(`Move to position (1–${order.length}). Currently ${cur + 1}:`, String(cur + 1));
    const n = parseInt(v, 10);
    if (!n || n < 1 || n > order.length || n - 1 === cur) return;
    const next = order.filter((x) => x !== sid);
    next.splice(n - 1, 0, sid);
    commit(next);
  };
  const resetAll = () => {
    if (window.confirm("Restore all segments in original order?")) {
      commit(segs.map((s) => s.id));
      setDisabled(new Set());
    }
  };
  // mods.toggle: Ctrl/Cmd-click adds or removes this row.
  // mods.range: Shift-click selects the whole run from the first selected
  // row (in list order) to this one, replacing the previous selection.
  const toggleSelect = (sid, mods) => {
    if (!mine) return; // selection only exists to drive batch edits
    setSelected((prev) => {
      if (mods?.range && prev.size) {
        const picked = order.filter((x) => prev.has(x));
        const a = order.indexOf(picked[0]);
        const b = order.indexOf(sid);
        if (a !== -1 && b !== -1) {
          const lo = Math.min(a, b);
          return new Set(order.slice(lo, Math.max(a, b) + 1));
        }
      }
      const next = new Set(prev);
      if (mods?.toggle) {
        if (next.has(sid)) next.delete(sid);
        else next.add(sid);
      } else {
        next.clear();
        next.add(sid);
      }
      return next;
    });
  };
  const clearSelection = () => setSelected(new Set());

  // Clicking the background — any empty space that belongs to neither a
  // segment row nor a control of its own — clears the selection. People reach
  // for that gesture without thinking to look for the toolbar's button.
  //
  // The pointer travel check matters more than it looks: a finished dnd-kit
  // reorder and a text-selection drag both end with a `click` that fires on
  // whatever the common ancestor of pointerdown and pointerup happened to be,
  // which for a drag is usually the page background. Without the check, every
  // drag would silently drop the selection it just acted on.
  //
  // 4px sits just under the PointerSensor's 5px activation distance, so any
  // gesture that could have started a drag is also too far to count as a click.
  const downAt = useRef(null);
  useEffect(() => {
    const onDown = (e) => { downAt.current = [e.clientX, e.clientY]; };
    const onDocClick = (e) => {
      const start = downAt.current;
      downAt.current = null;
      if (!selected.size) return; // nothing selected — nothing to clear
      if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 4) return;
      if (!(e.target instanceof Node)) return;
      // Row clicks belong to the row: SegmentRow decides what a plain,
      // Ctrl/Cmd or Shift click on a row means.
      if (e.target.closest(".seg")) return;
      // Controls keep their own meaning. This is what stops the toolbar's
      // buttons from dismissing the selection they act on.
      if (e.target.closest("button, a, input, select, textarea, label")) return;
      setSelected(new Set());
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("click", onDocClick);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("click", onDocClick);
    };
  }, [selected.size]);
  // ---- groups ----
  // A group is a run of segments that follow each other, so only a contiguous
  // selection can become one — that is also what lets the whole group be moved
  // later as a single block. `groupable` is null when the selection does not
  // qualify, and drives both the button's state and the grouping itself.
  const groupable = useMemo(
    () => contiguousSelection(order, selected),
    [order, selected]
  );
  const groupSelection = () => {
    if (!mine || !groupable) return;
    const ids = groupable;
    const name = window.prompt("Name this group:", `Group ${groups.length + 1}`);
    if (name === null) return; // cancelled
    const trimmed = name.trim();
    if (!trimmed) return;
    commitGroups(createGroup(groups, trimmed.slice(0, 60), ids));
    setSelected(new Set());
  };
  const renameAGroup = (gid) => {
    const g = groups.find((x) => x.id === gid);
    if (!g) return;
    const name = window.prompt("Group name:", g.name);
    if (name === null) return;
    const next = renameGroup(groups, gid, name);
    if (next !== groups) commitGroups(next);
  };
  const recolorAGroup = (gid) => commitGroups(recolorGroup(groups, gid));
  const dissolveAGroup = (gid) => {
    if (!window.confirm("Ungroup these segments? They stay in the list, in the same order.")) return;
    commitGroups(dissolveGroup(groups, gid));
    setCollapsed((prev) => {
      if (!prev.has(gid)) return prev;
      const next = new Set(prev);
      next.delete(gid);
      return next;
    });
  };
  const toggleCollapse = (gid) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(gid)) next.delete(gid);
      else next.add(gid);
      return next;
    });

  // Resolve whatever a drag landed on to a real segment id that `moveBlock` can
  // use as an anchor. A row's id is its own. A header's (`group:<id>`) is not in
  // the order at all, so it has to stand in for one of the group's members — and
  // which one depends on which side the drag came from, because `moveBlock`
  // inserts *after* an anchor the block arrived at from above and *before* one it
  // arrived at from below. Picking the group's last member when arriving from
  // above and its first when arriving from below is what puts the block at the
  // group's edge; anchoring on the first member either way would land a block
  // arriving from above *between* the group's first two members and split the
  // group, breaking the contiguity every block move depends on.
  const memberAnchor = (id, moving) => {
    if (typeof id !== "string" || !id.startsWith(GROUP_PREFIX)) return id;
    const g = groups.find((x) => x.id === id.slice(GROUP_PREFIX.length));
    if (!g) return null;
    // Sorted by list position rather than taken as stored: a group hand-edited
    // in Firestore can have `segs` out of sequence. `posOf` rather than
    // `order.indexOf`, because this comparator runs once per pair compared.
    const segs = g.segs
      .filter((sid) => posOf.has(sid))
      .sort((a, b) => posOf.get(a) - posOf.get(b));
    if (!segs.length) return null; // nothing left to drop it next to
    // A loop, not `Math.min(...moving.map(...))`: spreading a group into a call
    // passes one argument per member, which overflows on a large one.
    let fromIdx = Infinity;
    for (const sid of moving) {
      const p = posOf.get(sid);
      if (p !== undefined && p < fromIdx) fromIdx = p;
    }
    return fromIdx < posOf.get(segs[segs.length - 1])
      ? segs[segs.length - 1]
      : segs[0];
  };
  // A drop that changes nothing must not cost an undo step.
  const sameOrder = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  // Move a whole group so it sits at `anchorId`, its members staying together
  // and in order. This works on the full order rather than the visible page, so
  // a group that spans a page boundary moves as one piece instead of being cut
  // in half by whichever page happens to be open.
  const moveGroup = (gid, anchorId) => {
    const g = groups.find((x) => x.id === gid);
    if (!g) return;
    const inOrder = new Set(order);
    const moving = g.segs.filter((sid) => inOrder.has(sid));
    const anchor = memberAnchor(anchorId, moving);
    if (anchor == null) return;
    const next = moveBlock(order, moving, anchor);
    if (!sameOrder(next, order)) commit(next);
  };
  // Release takes a segment out of its group and drops it in right after the
  // group — the group keeps its remaining members in order.
  const releaseOne = (sid) => {
    if (!mine) return;
    const { groups: nextGroups, order: nextOrder } = releaseSegments(groups, order, [sid]);
    if (nextGroups === groups && nextOrder === order) return; // not grouped
    commitBoth(nextOrder, nextGroups);
  };
  const batchDelete = () => {
    if (!selected.size) return;
    commit(order.filter((x) => !selected.has(x)));
    setSelected(new Set());
  };
  const batchDisable = (dis) => {
    if (!selected.size) return;
    setDisabled((prev) => {
      const next = new Set(prev);
      selected.forEach((sid) => {
        if (dis) next.add(sid);
        else next.delete(sid);
      });
      return next;
    });
    setSelected(new Set());
  };

  // ---- pagination ----
  const pages = Math.max(1, Math.ceil(order.length / pageSize));
  const cur = Math.min(page, pages - 1);
  const start = cur * pageSize;
  // Memoised to keep the array's identity: `headerAt` is keyed on it and
  // `SortableContext` is handed it directly.
  const pageIds = useMemo(
    () => order.slice(start, start + pageSize),
    [order, start, pageSize]
  );

  // ---- groups, as rendered on this page ----
  const groupOf = useMemo(() => segmentGroupMap(groups), [groups]);
  // A group's header sits above its first member *on this page*, so it follows
  // the segments around when they are dragged rather than fighting the order.
  const headerAt = useMemo(() => {
    const m = new Map();
    pageIds.forEach((sid, i) => {
      const gi = groupOf.get(sid);
      if (gi != null && !m.has(gi)) m.set(gi, i);
    });
    return m;
  }, [pageIds, groupOf]);
  // Playable length of each group, in seconds. Only *enabled* segments count:
  // a disabled row is skipped by the render, so counting its time would
  // overstate how long the group actually is.
  const groupSeconds = useMemo(() => {
    const m = new Map();
    for (const g of groups) {
      let total = 0;
      for (const sid of g.segs) {
        if (disabled.has(sid)) continue;
        const s = segs[sid];
        // A group edited by hand in Firestore can name a segment that no
        // longer exists; skip it rather than reading off the end of the array.
        if (s) total += Math.max(0, s.end - s.start);
      }
      m.set(g.id, total);
    }
    return m;
  }, [groups, disabled, segs]);
  // Grouped members of the current selection — drives the batch "Release"
  // button. Rows outside the selection (or not in any group) are ignored.
  const selectedGrouped = useMemo(
    () => [...selected].filter((sid) => groupOf.has(sid)),
    [selected, groupOf]
  );
  const releaseSelection = () => {
    if (!mine || !selectedGrouped.length) return;
    const { groups: nextGroups, order: nextOrder } = releaseSegments(groups, order, selectedGrouped);
    commitBoth(nextOrder, nextGroups);
    setSelected(new Set());
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const onDragEnd = ({ active, over }) => {
    cancelExpand();
    if (!over) return;
    // A group header is dragged by its own id rather than a segment's, so it
    // takes every member with it instead of a single row.
    if (typeof active.id === "string" && active.id.startsWith(GROUP_PREFIX)) {
      moveGroup(active.id.slice(GROUP_PREFIX.length), over.id);
      return;
    }
    if (active.id === over.id) return;

    // One drop rule covers every case, because `groupOf` is either a group
    // index or undefined: where the row lands and which group that group is
    // decide whether this is a reorder, a join, a move between groups, or a
    // rejection.

    const activeGroup = groupOf.get(active.id);

    // Which rows travel. A multi-row drag moves the contiguous selection the
    // dragged row belongs to, so the block keeps its shape; a scattered
    // selection falls back to the row under the pointer.
    let moving = contiguousSelection(order, selected);
    if (moving && !moving.includes(active.id)) moving = null;
    if (!moving) moving = [active.id];
    // Only members of the dragged row's own group travel with it — a selection
    // that straddles a group boundary moves that group, not both halves.
    if (activeGroup != null) {
      const own = moving.filter((sid) => groupOf.get(sid) === activeGroup);
      moving = own.includes(active.id) ? own : [active.id];
    }

    // `over` may be a header rather than a row, which is not in the order at
    // all, so it is resolved to one of the group's members first. The moving
    // block has to be known by then, because which member stands in for the
    // header depends on which side of it the block arrives from.
    const anchor = memberAnchor(over.id, moving);
    if (anchor == null) return; // nothing to drop it next to

    const targetGroup = groupOf.get(anchor);
    const nextOrder = moveBlock(order, moving, anchor);
    if (sameOrder(nextOrder, order)) return; // landed where it already was

    if (targetGroup == null) {
      // Dropped among ungrouped rows. A grouped row cannot leave its group, so
      // the drop is refused and the row snaps back where it was.
      if (activeGroup != null) return;
      commit(nextOrder);
      return;
    }
    if (targetGroup === activeGroup) {
      // Rearranging inside the group it is already in: membership is unchanged,
      // so `groups` does not need rewriting — moveBlock sorts each block by
      // list position, which is what keeps a group's members in order.
      commit(nextOrder);
      return;
    }
    // Joining, or moving between groups, changes membership as well as order —
    // one edit as far as undo is concerned, so both halves go in one entry.
    commitBoth(nextOrder, mergeIntoGroup(groups, groups[targetGroup].id, moving, nextOrder));
  };

  // Dragging toward a collapsed group expands it, so its members become visible
  // and droppable instead of hiding behind the bar. It takes a second of hover
  // first, because a drag that only passes over the bar on its way somewhere
  // else should not reflow the list underneath the pointer.
  const expandTimer = useRef(null);
  const cancelExpand = () => {
    if (!expandTimer.current) return;
    clearTimeout(expandTimer.current.handle);
    expandTimer.current = null;
  };
  // Without this a drag abandoned mid-gesture leaves the timer armed, and it
  // opens a group nobody is dragging toward.
  useEffect(() => () => cancelExpand(), []);

  const onDragOver = ({ active, over }) => {
    const isHeader =
      over && typeof over.id === "string" && over.id.startsWith(GROUP_PREFIX);
    const gid = isHeader ? over.id.slice(GROUP_PREFIX.length) : null;
    // Every exit cancels. `over` only changes when the collision target does,
    // so a pointer that has moved off the bar is only ever seen leaving it.
    if (!gid) return cancelExpand();
    // A header is a drop target under its own id, so collision detection
    // reports it as `over` the instant its grip is picked up — expanding then
    // would open the group underneath the drag that is moving it. A row's id
    // never carries the group prefix, so this only ever matches a group drag.
    if (active.id === over.id) return cancelExpand();
    if (!collapsed.has(gid)) return cancelExpand();
    // Still counting the same group: leave its clock running rather than
    // restarting it on every collision event.
    if (expandTimer.current?.gid === gid) return;
    cancelExpand();
    expandTimer.current = {
      gid,
      handle: setTimeout(() => {
        expandTimer.current = null;
        setCollapsed((prev) => {
          if (!prev.has(gid)) return prev;
          const next = new Set(prev);
          next.delete(gid);
          return next;
        });
      }, EXPAND_DELAY_MS),
    };
  };

  // ---- preview of the edit ----
  const renderOrder = useMemo(() => order.filter((x) => !disabled.has(x)), [order, disabled]);
  const disabledCount = useMemo(() => order.filter((x) => disabled.has(x)).length, [order, disabled]);
  const ranges = useMemo(() => buildRanges(renderOrder, segs), [renderOrder, segs]);
  const preview = usePreview(videoRef, ranges);

  // follow the playhead: switch page + scroll the active row into view
  useEffect(() => {
    if (!preview.playing || preview.activeId == null) return;
    // Runs on every playhead tick, so look the row up rather than scan for it.
    const idx = posOf.get(preview.activeId);
    if (idx === undefined) return; // not a live row — nothing to follow
    if (Math.floor(idx / PAGE_SIZE) !== cur) setPage(Math.floor(idx / PAGE_SIZE));
    document.getElementById(`seg-${idx + 1}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [preview.activeId, preview.playing]); // eslint-disable-line react-hooks/exhaustive-deps

  const deleted = useMemo(() => {
    const keep = new Set(order);
    return segs.filter((s) => !keep.has(s.id));
  }, [order, segs]);
  const [showAllDeleted, setShowAllDeleted] = useState(false);

  const exportJson = () => {
    const data = {
      source: proj.videoName,
      totalDuration: ranges.reduce((a, r) => a + r.end - r.start, 0),
      ranges: ranges.map((r) => ({
        start: fmtPremiere(r.start),
        end: fmtPremiere(r.end),
        startSeconds: r.start,
        endSeconds: r.end,
      })),
      segmentOrder: renderOrder,
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = `${proj.name.replace(/\W+/g, "_")}_edit.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (error) return <div className="center"><div className="card"><p className="error">{error}</p><Link to="/">← Back</Link></div></div>;
  if (!proj) return <div className="center">Loading…</div>;

  const saveBadge = !mine
    ? <><Icon name="lock" size={14} /> Read-only</>
    : {
      saved: <><Icon name="check" size={14} /> Saved</>,
      saving: <><Icon name="clock" size={14} /> Saving…</>,
      error: <><Icon name="alert" size={14} /> Not saved — retry by editing</>,
    }[save];

  return (
    <div className="page wide">
      <header className="bar" ref={setBarRef}>
        {/* Row one: navigation, project name, save state, and the actions that
            are always available. */}
        <div className="bar-row">
          <Link to="/">← Projects</Link>
          <h1>{proj.name}</h1>
          <span className="spacer" />
          <span className={`small status-line ${save === "error" ? "error" : "muted"}`}>{saveBadge}</span>
          {mine && (
            <>
              <button onClick={undo} disabled={!history.length}><Icon name="undo" size={15} /> Undo</button>
              <button onClick={resetAll}>Reset</button>
            </>
          )}
          <button onClick={exportJson}><Icon name="download" size={15} /> Export edit (JSON)</button>
          <ThemeToggle />
        </div>
        {/* Row two: the selection toolbar. It is always rendered and merely
            goes inactive with nothing selected — mounting it on the first
            selection grew the header by a row and shoved the whole editor
            down, which is a jarring thing for a click to do. */}
        <div className="bar-row sub">
          <span className="small muted sel-count">
            {selected.size ? `${selected.size} selected` : "No selection"}
          </span>
          <button
            onClick={groupSelection}
            disabled={!groupable}
            title={
              !selected.size
                ? "Select segments to group them"
                : selected.size < 2
                  ? "Select at least two segments to group them"
                  : groupable
                    ? `Group these ${groupable.length} segments into a collapsible group`
                    : "Only segments that follow each other can be grouped — select a run of rows"
            }
          >
            <Icon name="stack" size={15} /> Group ({groupable ? groupable.length : selected.size})
          </button>
          {/* Always present, unlike the row it lives in: dropping it in and out
              would slide everything to its left sideways every time the
              selection touched a group. */}
          <button
            onClick={releaseSelection}
            disabled={!selectedGrouped.length}
            title={
              !selectedGrouped.length
                ? "Select grouped segments to release them from their group"
                : `Release ${selectedGrouped.length} grouped segment${selectedGrouped.length === 1 ? "" : "s"} — they leave their group${selectedGrouped.length === 1 ? "" : "s"} and land right after it`
            }
          >
            <Icon name="release" size={15} /> Release ({selectedGrouped.length})
          </button>
          {/* Icon plus the count only — the verbs are in the tooltip, and
              repeating "Disable / Enable / Delete" three times in one bar
              buried the number each one acts on. */}
          <button onClick={() => batchDisable(true)} disabled={!selected.size} title={selected.size ? `Disable ${selected.size} selected` : "Select segments to disable them"} aria-label={selected.size ? `Disable ${selected.size} selected` : "Disable selected segments"}><Icon name="power" size={15} /> {selected.size}</button>
          <button onClick={() => batchDisable(false)} disabled={!selected.size} title={selected.size ? `Enable ${selected.size} selected` : "Select segments to enable them"} aria-label={selected.size ? `Enable ${selected.size} selected` : "Enable selected segments"}><Icon name="replay" size={15} /> {selected.size}</button>
          <button className="danger" onClick={batchDelete} disabled={!selected.size} title={selected.size ? `Delete ${selected.size} selected` : "Select segments to delete them"} aria-label={selected.size ? `Delete ${selected.size} selected` : "Delete selected segments"}><Icon name="x" size={15} /> {selected.size}</button>
          <button onClick={clearSelection} disabled={!selected.size}>Clear selection</button>
        </div>
      </header>

      <div className="layout">
        <aside className="player">
          <video ref={videoRef} src={videoUrl} preload="auto" playsInline muted={false} />
          <div className="controls">
            <button className="primary" onClick={preview.toggle} disabled={!ranges.length}>
              {preview.playing ? <><Icon name="pause" size={15} /> Pause</> : <><Icon name="play" size={15} /> Play edit</>}
            </button>
            <span className="small">{fmt(preview.elapsed)} / {fmt(preview.total)}</span>
          </div>
          <p className="small muted">
            Edit: {order.length}/{segs.length} segments ({order.length - disabledCount} active
            {disabledCount ? `, ${disabledCount} disabled` : ""}) · {fmt(preview.total)} of {fmt(proj.duration)}.
            Click a timestamp to play the edit from that segment.
          </p>
        </aside>

        <main>
          {!mine && (
            <div className="lock-banner">
              <Icon name="lock" size={15} />
              <span>
                {holder
                  ? `${holder.email ? `${holder.email} is editing this project right now.` : "Somebody else is editing this project right now."} You can watch and play the edit, but only one person can change it at a time.`
                  : lockBusy ? "Taking the edit lock…" : "This project is read-only. Take the edit lock to start editing it."}
              </span>
              <button onClick={takeOver} disabled={lockBusy}>
                {holder ? "Take over editing" : lockBusy ? "Taking…" : "Take over"}
              </button>
            </div>
          )}
          {lockError && <p className="error">{lockError}</p>}

          <div className="pager">
            <button onClick={() => setPage(cur - 1)} disabled={cur === 0}>‹ Prev</button>
            <span className="small">
              Page {cur + 1} / {pages} · segments {order.length ? start + 1 : 0}–{Math.min(start + pageSize, order.length)} of {order.length}
            </span>
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }}>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
              <option value={200}>200 / page</option>
              <option value={500}>500 / page</option>
            </select>
            <button onClick={() => setPage(cur + 1)} disabled={cur >= pages - 1}>Next ›</button>
          </div>

          {groups.length > 0 && (
            <div className="grp-toolbar">
              <span className="small muted">
                {groups.length} group{groups.length === 1 ? "" : "s"} · {groups.reduce((a, g) => a + g.segs.length, 0)} grouped segments
              </span>
            </div>
          )}

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={cancelExpand}>
            <SortableContext items={pageIds} strategy={verticalListSortingStrategy}>
              {pageIds.map((sid, i) => {
                const gi = groupOf.get(sid);
                const g = gi != null ? groups[gi] : null;
                const isCollapsed = g != null && collapsed.has(g.id);
                // The header marks the group's first member *on this page*, so a
                // group that spans a page boundary gets a header on each page it
                // covers instead of vanishing on the second one.
                const showHeader = g != null && headerAt.get(gi) === i;
                // Collapsed means collapsed — not one member row left over
                // alongside the header, which is what the first member used to do.
                if (isCollapsed && !showHeader) return null;
                return (
                  <Fragment key={sid}>
                    {showHeader && (
                      <GroupHeader
                        group={g}
                        count={g.segs.length}
                        seconds={groupSeconds.get(g.id)}
                        collapsed={collapsed.has(g.id)}
                        readOnly={!mine}
                        onToggle={() => toggleCollapse(g.id)}
                        onRename={() => renameAGroup(g.id)}
                        onRecolor={() => recolorAGroup(g.id)}
                        onDissolve={() => dissolveAGroup(g.id)}
                      />
                    )}
                    {!isCollapsed && (
                      <SegmentRow
                        seg={segs[sid]}
                        pos={start + i + 1}
                        speaker={speakerNames[segs[sid].speaker] ?? segs[sid].speaker}
                        groupColor={g ? g.color : null}
                        active={preview.activeId === sid}
                        disabled={disabled.has(sid)}
                        selected={selected.has(sid)}
                        readOnly={!mine}
                        onPlay={preview.play}
                        onDelete={remove}
                        onToggleDisabled={toggleDisabled}
                        onMove={move}
                        onEditTime={editTime}
                        onSelect={toggleSelect}
                        onRelease={releaseOne}
                      />
                    )}
                  </Fragment>
                );
              })}
            </SortableContext>
          </DndContext>
          {order.length === 0 && <p className="muted">All segments deleted. Restore some below.</p>}

          <div className="pager">
            <button onClick={() => setPage(cur - 1)} disabled={cur === 0}>‹ Prev</button>
            <span className="small">Page {cur + 1} / {pages}</span>
            <button onClick={() => setPage(cur + 1)} disabled={cur >= pages - 1}>Next ›</button>
          </div>

          <button className="link" onClick={() => setShowDeleted(!showDeleted)}>
            <Icon name={showDeleted ? "chevronDown" : "chevronRight"} size={15} /> Deleted segments ({deleted.length})
          </button>
          {showDeleted && (
            <div className="deleted">
              {deleted.slice(0, showAllDeleted ? deleted.length : PAGE_SIZE).map((s) => (
                <div className="seg" key={s.id}>
                  <span className="ts static">{fmt(s.start)}</span>
                  <div className="txt">{s.text}</div>
                  {mine && <div className="acts"><button onClick={() => restore(s.id)}>Restore</button></div>}
                </div>
              ))}
              {!showAllDeleted && deleted.length > PAGE_SIZE && (
                <button className="link" onClick={() => setShowAllDeleted(true)}>
                  Show all {deleted.length} segments
                </button>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
