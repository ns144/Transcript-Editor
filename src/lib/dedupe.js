import { collection, getDocs, doc, updateDoc, writeBatch } from "firebase/firestore";
import { db } from "../firebase";

// Keep only the first occurrence of each id in a list.
export function dedupeIds(ids) {
  const seen = new Set();
  const out = [];
  for (const id of ids ?? []) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

// One pass over every project: drop duplicate ids from `edit` and `disabled`
// (keeping the first occurrence), then recompute `keptCount`. Projects whose
// data was already clean are left untouched. Returns a per-project summary.
export async function dedupeAllProjects() {
  const snap = await getDocs(collection(db, "projects"));
  const report = { scanned: 0, fixed: 0, skipped: 0, errors: [], details: [] };

  for (const pDoc of snap.docs) {
    report.scanned++;
    const p = pDoc.data();
    const edit = Array.isArray(p.edit) ? p.edit : [];
    const disabled = Array.isArray(p.disabled) ? p.disabled : [];
    const cleanEdit = dedupeIds(edit);
    const cleanDisabled = dedupeIds(disabled);

    if (cleanEdit.length === edit.length && cleanDisabled.length === disabled.length) {
      report.skipped++;
      continue;
    }

    try {
      const batch = writeBatch(db);
      batch.update(pDoc.ref, {
        edit: cleanEdit,
        disabled: cleanDisabled,
        keptCount: cleanEdit.filter((x) => !cleanDisabled.includes(x)).length,
      });
      await batch.commit();
      report.fixed++;
      report.details.push({
        name: p.name || pDoc.id,
        editRemoved: edit.length - cleanEdit.length,
        disabledRemoved: disabled.length - cleanDisabled.length,
      });
    } catch (e) {
      report.errors.push({ name: p.name || pDoc.id, message: String(e?.message || e) });
    }
  }
  return report;
}