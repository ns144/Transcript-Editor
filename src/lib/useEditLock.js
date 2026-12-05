import { useCallback, useEffect, useRef, useState } from "react";
import {
  doc, onSnapshot, runTransaction, updateDoc, deleteDoc, serverTimestamp, Timestamp,
} from "firebase/firestore";
import { db } from "../firebase";

// A held lock dies LOCK_TTL_MS after its last heartbeat, so a closed tab, a
// crash or a lost connection frees the project again without anyone having to
// click "release". The heartbeat keeps it alive while the tab is open.
export const LOCK_TTL_MS = 120_000;
const HEARTBEAT_MS = 45_000;

const lockRef = (pid) => doc(db, "projects", pid, "lock", "state");

// Single-editor lock for one project. Returns who holds it, whether the caller
// holds it, and a takeOver() that steals an expired (or free) lock.
export default function useEditLock(pid, uid, email) {
  const [lock, setLock] = useState(null); // { uid, email } of the holder, null when free
  const [mine, setMine] = useState(false);
  // Opening the editor always tries to take the lock, so it is busy from the
  // very first paint — the UI must not offer "take over" before that lands.
  const [busy, setBusy] = useState(Boolean(pid));
  const [error, setError] = useState("");
  const mineRef = useRef(false);
  const aliveRef = useRef(false);
  const releaseTimer = useRef(null);

  const setHeld = useCallback((v) => { mineRef.current = v; setMine(v); }, []);

  // Live view of the lock document, so a takeover or an expiry is noticed at
  // once rather than at the next failed write.
  useEffect(() => {
    if (!pid) return undefined;
    return onSnapshot(lockRef(pid), (snap) => {
      const d = snap.exists() ? snap.data() : null;
      setLock(d ? { uid: d.uid, email: d.email ?? null } : null);
      if (!d || d.uid !== uid) setHeld(false);
    });
  }, [pid, uid, setHeld]);

  const acquire = useCallback(async () => {
    if (!pid || !uid) { setBusy(false); return false; }
    setBusy(true);
    setError("");
    try {
      // The transaction makes "read the current lock, then take it" atomic:
      // two people clicking take over at the same moment can't both win.
      await runTransaction(db, async (tx) => {
        const ref = lockRef(pid);
        const snap = await tx.get(ref);
        const now = Date.now();
        const cur = snap.exists() ? snap.data() : null;
        if (cur && cur.uid !== uid && cur.expiresAt?.toMillis?.() > now) {
          const e = new Error("The project is being edited by someone else.");
          e.locked = true;
          throw e;
        }
        await tx.set(ref, {
          uid,
          email: email ?? null,
          at: serverTimestamp(),
          expiresAt: Timestamp.fromDate(new Date(now + LOCK_TTL_MS)),
        });
      });
      setHeld(true);
      return true;
    } catch (e) {
      setHeld(false);
      setError(e.locked ? "Someone else is editing this project." : e.message || String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, [pid, uid, email, setHeld]);

  const release = useCallback(async () => {
    if (!mineRef.current) return;
    setHeld(false);
    try { await deleteDoc(lockRef(pid)); } catch { /* gone, or taken over */ }
  }, [pid, setHeld]);

  // Take the lock on open, drop it on close.
  useEffect(() => {
    aliveRef.current = true;
    if (releaseTimer.current) {
      clearTimeout(releaseTimer.current);
      releaseTimer.current = null;
    }
    acquire();
    return () => {
      aliveRef.current = false;
      // React StrictMode mounts, unmounts and remounts in development, so the
      // release is deferred: if the component is still alive on the next tick
      // this was only a remount and the lock stays ours.
      releaseTimer.current = setTimeout(() => {
        if (!aliveRef.current) release();
      }, 0);
    };
  }, [acquire, release]);

  // Keep the lock alive while the tab is open.
  useEffect(() => {
    if (!mine || !pid) return undefined;
    const beat = setInterval(() => {
      updateDoc(lockRef(pid), {
        expiresAt: Timestamp.fromDate(new Date(Date.now() + LOCK_TTL_MS)),
      }).catch(() => setHeld(false)); // taken over, or the lock was released
    }, HEARTBEAT_MS);
    return () => clearInterval(beat);
  }, [mine, pid, setHeld]);

  // Best effort: a closing tab gives the lock back immediately. If that write
  // never lands, the TTL above frees the project anyway.
  useEffect(() => {
    if (!mine || !pid) return undefined;
    const bye = () => { if (mineRef.current) deleteDoc(lockRef(pid)).catch(() => {}); };
    window.addEventListener("pagehide", bye);
    window.addEventListener("beforeunload", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      window.removeEventListener("beforeunload", bye);
    };
  }, [mine, pid]);

  const holder = lock && lock.uid !== uid ? lock : null;

  return {
    lock,
    mine,
    busy,
    error,
    holder,            // non-null while somebody else holds the lock
    takeOver: acquire, // re-acquire (succeeds once a held lock has expired)
    release,
  };
}