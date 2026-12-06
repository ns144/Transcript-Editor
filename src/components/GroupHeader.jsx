import { useDraggable, useDroppable } from "@dnd-kit/core";
import Icon from "./Icon";

// The bar that a group's segments sit under. Collapsing hides the members
// entirely; the grip moves the whole group as one block.
export default function GroupHeader({ group, count, seconds, collapsed, readOnly, onToggle, onRename, onRecolor, onDissolve }) {
  // Dragged under its own id rather than a segment's, so Editor can tell a
  // group drag from a row drag and move every member at once.
  const { attributes, listeners, setNodeRef: setDragRef, transform, isDragging } = useDraggable({
    id: `group:${group.id}`,
    disabled: readOnly,
  });
  // Also a drop target: a collapsed group's member rows are not rendered, so
  // they cannot be dropped on, and without this the header would be a dead zone
  // for a drag heading into the group. Editor resolves the id back to one of
  // the group's members before using it as an anchor, because moveBlock only
  // understands ids that are in the order.
  const { setNodeRef: setDropRef } = useDroppable({
    id: `group:${group.id}`,
    disabled: readOnly,
  });
  // Both hooks measure the one node, so both refs have to land on it.
  const setNodeRef = (el) => {
    setDragRef(el);
    setDropRef(el);
  };
  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, position: "relative", zIndex: 2 }
    : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`grp-head g${group.color} ${isDragging ? "dragging" : ""}`}
    >
      {!readOnly && (
        <button
          className="grp-handle"
          {...attributes}
          {...listeners}
          title="Drag to move the whole group"
          aria-label={`Move group “${group.name}”`}
        >
          <Icon name="grip" />
        </button>
      )}
      <button
        className="grp-toggle"
        onClick={onToggle}
        aria-expanded={!collapsed}
        title={collapsed ? "Expand group" : "Collapse group"}
      >
        <Icon name={collapsed ? "chevronRight" : "chevronDown"} size={15} />
        <span className="grp-name">{group.name}</span>
        {/* The group's playable length. Disabled segments are already excluded
            upstream, so this is the time the group would really take. */}
        <span className="grp-dur" title="Length of the group's enabled segments">
          {Math.round(seconds)}s
        </span>
        <span className="grp-meta">
          {collapsed ? `${count} hidden` : `${count} segment${count === 1 ? "" : "s"}`}
        </span>
      </button>
      {!readOnly && (
        <>
          <button
            className="grp-swatch"
            onClick={onRecolor}
            title="Next shade"
            aria-label="Change group shade"
          />
          <div className="acts">
            <button onClick={onRename} title="Rename group" aria-label="Rename group"><Icon name="pencil" size={15} /></button>
            <button onClick={onDissolve} title="Ungroup — the segments stay where they are" aria-label="Ungroup"><Icon name="x" size={15} /></button>
          </div>
        </>
      )}
    </div>
  );
}