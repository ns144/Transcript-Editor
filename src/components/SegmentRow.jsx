import { useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { fmt } from "../lib/util";
import Icon from "./Icon";

export default function SegmentRow({ seg, pos, speaker, groupColor, active, disabled, selected, readOnly, onPlay, onDelete, onToggleDisabled, onMove, onEditTime, onSelect, onRelease }) {
  // The DOM id follows the row's *position* in the edited order, not the
  // segment id: dnd-kit/scroll lookups target the rendered row, and two
  // different positions must never share one id (duplicated ids make
  // getElementById return the wrong node after a drag).
  const rowId = `seg-${pos}`;
  // Read-only (somebody else holds the edit lock): no drag, no row actions,
  // but the timestamps stay clickable so the edit can still be previewed.
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: seg.id, disabled: readOnly });
  const [editing, setEditing] = useState(false);
  const style = { transform: CSS.Transform.toString(transform), transition };

  const saveTime = (e) => {
    e.preventDefault();
    const form = e.target;
    const start = parseFloat(form.start.value) || 0;
    const end = parseFloat(form.end.value) || 0;
    if (end > start) {
      onEditTime(seg.id, start, end);
      setEditing(false);
    }
  };

  const handleRowClick = (e) => {
    if (e.target.closest("button") || e.target.closest("input")) return;
    // Ctrl/Cmd toggles a single row in or out; Shift extends the selection to
    // the run between the first selected row and this one.
    onSelect(seg.id, { toggle: e.ctrlKey || e.metaKey, range: e.shiftKey });
  };

  // groupColor is the group's *shade* (0-5, mapped to --g0..--g5 in styles.css),
  // deliberately not its index in the groups array: dissolving or recolouring a
  // group shifts one without the other, and the row's colour bar has to keep
  // matching its header's.
  return (
    <div
      id={rowId}
      ref={setNodeRef}
      style={style}
      onClick={handleRowClick}
      className={`seg ${groupColor != null ? `grouped g${groupColor}` : ""} ${active ? "active" : ""} ${disabled ? "disabled" : ""} ${selected ? "selected" : ""} ${isDragging ? "dragging" : ""} ${readOnly ? "ro" : ""}`}
    >
      {!readOnly && (
        <button className="handle" {...attributes} {...listeners} aria-label="Drag to reorder" title="Drag to reorder"><Icon name="grip" /></button>
      )}
      <button className="ts" onClick={() => onPlay(seg.id)} title="Play the edit from here">
        <span className="ts-play"><Icon name="play" size={13} /> {fmt(seg.start)}</span>
        <small>{Math.max(1, Math.round(seg.end - seg.start))}s</small>
      </button>
      <div className="txt">
        {speaker && <span className="spk">{speaker}</span>}
        {seg.text}
      </div>
      {!readOnly && (
        <div className="acts">
          <button onClick={() => setEditing(!editing)} title="Edit timestamps" aria-label="Edit timestamps"><Icon name="pencil" size={16} /></button>
          <button
            onClick={() => onMove(seg.id)}
            disabled={groupColor != null}
            title={groupColor != null ? "Grouped segments can only be rearranged inside their group" : "Move to position…"}
          >#{pos}</button>
          {groupColor != null && (
            <button onClick={() => onRelease(seg.id)} title="Release from group — the segment lands right after the group" aria-label="Release from group"><Icon name="release" size={16} /></button>
          )}
          <button className={disabled ? "on" : ""} onClick={() => onToggleDisabled(seg.id)} title={disabled ? "Enable segment (include in render)" : "Disable segment (skip in render)"} aria-label={disabled ? "Enable segment" : "Disable segment"}><Icon name={disabled ? "replay" : "power"} size={16} /></button>
          <button onClick={() => onDelete(seg.id)} title="Delete segment" aria-label="Delete segment"><Icon name="x" size={16} /></button>
        </div>
      )}
      {editing && (
        <form className="time-edit" onSubmit={saveTime}>
          <label>
            Start (s)
            <input name="start" type="number" step="0.1" min="0" defaultValue={seg.start} />
          </label>
          <label>
            End (s)
            <input name="end" type="number" step="0.1" min="0" defaultValue={seg.end} />
          </label>
          <div className="time-actions">
            <button type="submit">Save</button>
            <button type="button" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}
