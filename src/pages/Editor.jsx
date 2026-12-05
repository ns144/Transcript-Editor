import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { doc, getDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { ref, getDownloadURL } from "firebase/storage";
import {
  DndContext, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors,
} from "@dnd-kit/core";
import {
  SortableContext, verticalListSortingStrategy, sortableKeyboardCoordinates, arrayMove,
} from "@dnd-kit/sortable";
import { db, storage } from "../firebase";
import { useAuth } from "../auth";
import { fmt, fmtPremiere, buildRanges } from "../lib/util";
import { usePreview } from "../lib/usePreview";
import useEditLock from "../lib/useEditLock";
import SegmentRow from "../components/SegmentRow";
import Icon from "../components/Icon";
import ThemeToggle from "../components/ThemeToggle";

const PAGE_SIZE = 100;

export default function Editor() {
  const { id } = useParams();
  const { user } = useAuth();
  // Only the holder of the edit lock may change anything; everybody else gets
  // a read-only view of the same live data.
  const { mine, busy: lockBusy, error: lockError, holder, takeOver } = useEditLock(id, user?.uid, user?.email);
  const videoRef = useRef(null);
  const savedRef = useRef(null); // last order known to be in Firestore
  const savedDisabledRef = useRef(null); // last disabled set known to be in Firestore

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
  const [history, setHistory] = useState([]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [save, setSave] = useState("saved");
  const [showDeleted, setShowDeleted] = useState(false);
  const [disabled, setDisabled] = useState(new Set());
  const [selected, setSelected] = useState(new Set());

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
        const initial = (p.edit ?? t.segments.map((s) => s.id)).filter((x) => valid.has(x));
        savedRef.current = initial;
        const savedDisabled = new Set((p.disabled ?? []).filter((x) => valid.has(x)));
        savedDisabledRef.current = savedDisabled;
        setDisabled(savedDisabled);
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
    if (order === s && disabled === savedDisabledRef.current) return;
    setSave("saving");
    const t = setTimeout(async () => {
      try {
        await updateDoc(doc(db, "projects", id), {
          edit: order,
          disabled: [...disabled],
          keptCount: order.filter((x) => !disabled.has(x)).length,
          updatedAt: serverTimestamp(),
        });
        savedRef.current = order;
        savedDisabledRef.current = disabled;
        setSave("saved");
      } catch {
        setSave("error");
      }
    }, 800);
    return () => clearTimeout(t);
  }, [order, disabled, proj, id, mine]);

  // ---- edit operations ----
  const commit = (next) => {
    setHistory((h) => [...h.slice(-49), order]);
    setOrder(next);
  };
  const undo = () => {
    if (!history.length) return;
    setOrder(history[history.length - 1]);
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
  const restore = (sid) => {
    // Insert by original position: `order` may have been dragged into any
    // order, so comparing ids with `>` would put the segment back in the
    // wrong place. Fall back to the end if the original order is unknown.
    const originalIdx = segs.findIndex((s) => s.id === sid);
    let at = -1;
    for (let i = 0; i < order.length; i++) {
      const pos = segs.findIndex((s) => s.id === order[i]);
      if (originalIdx !== -1 && pos > originalIdx) { at = i; break; }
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
  const toggleSelect = (sid, multi) => {
    if (!mine) return; // selection only exists to drive batch edits
    setSelected((prev) => {
      const next = new Set(prev);
      if (multi) {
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
  const pageIds = order.slice(start, start + pageSize);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const onDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return;
    const activeIdx = pageIds.indexOf(active.id);
    const overIdx = pageIds.indexOf(over.id);
    if (activeIdx === -1 || overIdx === -1) return;

    // If dragging a selected segment and multiple are selected, move them all
    if (selected.has(active.id) && selected.size > 1) {
      const selectedIds = new Set([...selected].filter((id) => pageIds.includes(id)));
      const targetIdx = overIdx;
      const moving = pageIds.filter((id) => selectedIds.has(id));
      const remaining = pageIds.filter((id) => !selectedIds.has(id));

      // Find where to insert the moving block
      let insertAt = 0;
      for (let i = 0; i < remaining.length; i++) {
        if (remaining[i] === over.id) {
          insertAt = targetIdx > activeIdx ? i + 1 : i;
          break;
        }
      }

      const newPageIds = [...remaining.slice(0, insertAt), ...moving, ...remaining.slice(insertAt)];
      commit([...order.slice(0, start), ...newPageIds, ...order.slice(start + PAGE_SIZE)]);
      return;
    }

    const moved = arrayMove(pageIds, activeIdx, overIdx);
    commit([...order.slice(0, start), ...moved, ...order.slice(start + PAGE_SIZE)]);
  };

  // ---- preview of the edit ----
  const renderOrder = useMemo(() => order.filter((x) => !disabled.has(x)), [order, disabled]);
  const disabledCount = useMemo(() => order.filter((x) => disabled.has(x)).length, [order, disabled]);
  const ranges = useMemo(() => buildRanges(renderOrder, segs), [renderOrder, segs]);
  const preview = usePreview(videoRef, ranges);

  // follow the playhead: switch page + scroll the active row into view
  useEffect(() => {
    if (!preview.playing || preview.activeId == null) return;
    const idx = order.indexOf(preview.activeId);
    if (idx >= 0 && Math.floor(idx / PAGE_SIZE) !== cur) setPage(Math.floor(idx / PAGE_SIZE));
    document.getElementById(`seg-${preview.activeId}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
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
        {selected.size > 0 && (
          <>
            <button onClick={() => batchDisable(true)} title={`Disable ${selected.size} selected`}><Icon name="power" size={15} /> Disable ({selected.size})</button>
            <button onClick={() => batchDisable(false)} title={`Enable ${selected.size} selected`}><Icon name="replay" size={15} /> Enable ({selected.size})</button>
            <button className="danger" onClick={batchDelete} title={`Delete ${selected.size} selected`}><Icon name="x" size={15} /> Delete ({selected.size})</button>
            <button onClick={clearSelection}>Clear selection</button>
          </>
        )}
        <button onClick={exportJson}><Icon name="download" size={15} /> Export edit (JSON)</button>
        <ThemeToggle />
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

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={pageIds} strategy={verticalListSortingStrategy}>
              {pageIds.map((sid, i) => (
                <SegmentRow
                  key={sid}
                  seg={segs[sid]}
                  pos={start + i + 1}
                  speaker={speakerNames[segs[sid].speaker] ?? segs[sid].speaker}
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
                />
              ))}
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
