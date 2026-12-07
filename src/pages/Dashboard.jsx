import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { signOut } from "firebase/auth";
import {
  collection, query, where, onSnapshot, doc, setDoc, updateDoc, deleteDoc, getDoc, serverTimestamp, deleteField,
} from "firebase/firestore";
import { ref, uploadBytesResumable, uploadBytes, deleteObject, getDownloadURL } from "firebase/storage";
import { auth, db, storage } from "../firebase";
import { useAuth } from "../auth";
import { fmt, parseTranscript, makeThumbnail } from "../lib/util";
import Icon from "../components/Icon";
import ThemeToggle from "../components/ThemeToggle";

function Thumb({ path }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    getDownloadURL(ref(storage, path)).then((u) => { if (alive) setUrl(u); }).catch(() => { /* no thumbnail */ });
    return () => { alive = false; };
  }, [path]);
  if (!url) return <div className="thumb placeholder"><Icon name="video" size={28} /></div>;
  return <img className="thumb" src={url} alt="" />;
}

// Newest first. `createdAt` is a server timestamp, so it is missing on docs
// that were written but not yet committed — treat those as "now".
const byNewest = (a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now());

// Files live at users/{uid}/projects/{pid}/… — the project whose id appears in
// the path is the one that uploaded (and therefore owns) the file. A duplicate
// reuses the original's path, so sharing a duplicate must also share that
// original project, or the shared person can't load the video: Storage rules
// authorize a file by the project id in its path, not by the project being
// opened. Returns the owning project's id, or null when it can't be told.
const ownerPidOf = (path) => {
  const parts = String(path || "").split("/");
  const i = parts.indexOf("projects");
  return i !== -1 && parts[i + 1] ? parts[i + 1] : null;
};

export default function Dashboard() {
  const { user } = useAuth();
  const myEmail = user.email?.toLowerCase() ?? null;
  const [owned, setOwned] = useState([]);
  const [shared, setShared] = useState([]);
  const [showNew, setShowNew] = useState(false);
  const [editing, setEditing] = useState(null); // project being edited
  const [sharing, setSharing] = useState(null); // project being shared

  useEffect(() => {
    // Two single-field queries => no composite index needed. Projects shared
    // with me are found by my verified email address, never by uid.
    const unsubOwn = onSnapshot(query(collection(db, "projects"), where("ownerId", "==", user.uid)), (snap) => {
      setOwned(snap.docs.map((d) => ({ id: d.id, ...d.data(), mine: true })).sort(byNewest));
      // Migration: projects created before sharing existed have no `sharedWith`
      // field. Backfill it once so every document the owner has looks the same
      // as one the app writes from now on. Idempotent — the next snapshot sees
      // the field and stops. The rules tolerate a missing field anyway; this
      // just keeps the data uniform.
      snap.docs.forEach((d) => {
        if (d.data().sharedWith === undefined) {
          updateDoc(d.ref, { sharedWith: [] }).catch(() => { /* denied; harmless */ });
        }
      });
    });
    const unsubShared = myEmail
      ? onSnapshot(query(collection(db, "projects"), where("sharedWith", "array-contains", myEmail)), (snap) => {
        setShared(snap.docs.map((d) => ({ id: d.id, ...d.data(), mine: false })).sort(byNewest));
      })
      : () => {};
    return () => { unsubOwn(); unsubShared(); };
  }, [user.uid, myEmail]);

  const projects = useMemo(() => {
    const byId = new Map();
    [...owned, ...shared].forEach((p) => { if (!byId.has(p.id)) byId.set(p.id, p); });
    return [...byId.values()].sort(byNewest);
  }, [owned, shared]);

  const remove = async (p) => {
    if (!window.confirm(`Delete "${p.name}" and its video?`)) return;
    // Duplicates share the same video/thumbnail files: only delete a file
    // when no other project still references it.
    const del = async (path, usedElsewhere) => {
      if (!path || usedElsewhere) return;
      try { await deleteObject(ref(storage, path)); } catch { /* already gone */ }
    };
    await del(p.videoPath, projects.some((x) => x.id !== p.id && x.videoPath === p.videoPath));
    await del(p.thumbPath, projects.some((x) => x.id !== p.id && x.thumbPath === p.thumbPath));
    // Drop the edit lock too, so the project is not left "locked". This is
    // denied while somebody else holds it; the leftover document is then inert,
    // because every rule that can reach it also reads the (now gone) project.
    try { await deleteDoc(doc(db, "projects", p.id, "lock", "state")); } catch { /* ignore */ }
    try { await deleteDoc(doc(db, "projects", p.id, "transcript", "main")); } catch { /* ignore */ }
    await deleteDoc(doc(db, "projects", p.id));
  };

  const duplicate = async (p) => {
    const mode = window.confirm("OK = duplicate with current edit state\nCancel = duplicate with original transcript") ? "current" : "original";
    try {
      const newId = doc(collection(db, "projects")).id;

      // Copy transcript
      const tSnap = await getDoc(doc(db, "projects", p.id, "transcript", "main"));
      const tData = tSnap.data();

      // The duplicate reuses the same video file (no binary copy needed) and
      // starts unshared. Sharing it also shares the original it points at —
      // see ShareProject — because the file's access is decided by the project
      // id in its path, which is the original's.
      const pRef = doc(db, "projects", newId);
      await setDoc(pRef, {
        ownerId: user.uid,
        ownerEmail: user.email,
        sharedWith: [],
        name: `${p.name} (copy)`,
        videoName: p.videoName,
        videoPath: p.videoPath,
        thumbPath: p.thumbPath,
        transcriptName: p.transcriptName,
        duration: p.duration,
        segmentCount: p.segmentCount,
        ...(mode === "current" && p.edit ? { keptCount: p.keptCount, edit: p.edit, disabled: p.disabled || [] } : {}),
        status: "ready",
        createdAt: serverTimestamp(),
      });

      await setDoc(doc(db, "projects", newId, "transcript", "main"), {
        segments: tData.segments,
        speakers: tData.speakers,
      });
    } catch (err) {
      alert(err.message || String(err));
    }
  };

  return (
    <div className="page">
      <header className="bar">
        <div className="bar-row">
          <div className="brand">
            <span className="brand-title">Transcript Editor</span>
            <span className="brand-subline">
              by <a href="https://nikolasschaber.de" target="_blank" rel="noopener noreferrer">Nikolas Schaber</a>
            </span>
          </div>
          <span className="spacer" />
          <span className="muted">{user.email}</span>
          <ThemeToggle />
          <button onClick={() => signOut(auth)}>Sign out</button>
          <button className="primary" onClick={() => setShowNew(true)}><Icon name="plus" size={15} /> New project</button>
        </div>
      </header>

      <h2 className="page-heading">Projects</h2>

      {projects.length === 0 && <p className="muted">No projects yet. Upload a video and its transcript to get started.</p>}
      <div className="grid">
        {projects.map((p) => {
          const sharedCount = (p.sharedWith ?? []).length;
          return (
            <div className="card" key={p.id}>
              <Thumb path={p.thumbPath} />
              <h3>
                {p.name}{" "}
                {p.mine
                  ? (sharedCount > 0 && (
                    <span className="badge" title="Other people can open and edit this project">
                      <Icon name="share" size={11} /> Shared with {sharedCount}
                    </span>
                  ))
                  : (
                    <span className="badge" title="This project belongs to somebody else">
                      <Icon name="share" size={11} /> {p.ownerEmail ? `Shared by ${p.ownerEmail}` : "Shared with you"}
                    </span>
                  )}
              </h3>
              <p className="muted small">{p.videoName}</p>
              <p className="small">
                {fmt(p.duration)} · {p.keptCount ?? p.segmentCount}/{p.segmentCount} segments
              </p>
              <p className="small status-line">
                {p.status === "ready" ? <><Icon name="check" size={14} /> Ready</>
                  : p.status === "uploading" ? <><Icon name="clock" size={14} /> Uploading…</>
                    : <><Icon name="alert" size={14} /> Upload failed</>}
              </p>
              <div className="row-actions">
                {p.status === "ready" ? <Link className="btn primary" to={`/project/${p.id}`}>Open editor</Link> : <span />}
                {p.mine && (
                  <div className="icon-actions">
                    <button onClick={() => setEditing(p)} title="Edit name and thumbnail" aria-label="Edit name and thumbnail" className="icon-btn"><Icon name="pencil" /></button>
                    <button onClick={() => duplicate(p)} title="Duplicate project" aria-label="Duplicate project" className="icon-btn"><Icon name="copy" /></button>
                    <button onClick={() => setSharing(p)} title="Share with another user" aria-label="Share with another user" className="icon-btn"><Icon name="share" /></button>
                    <button onClick={() => remove(p)} title="Delete project" aria-label="Delete project" className="icon-btn danger"><Icon name="x" /></button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {showNew && <NewProject uid={user.uid} email={user.email} onClose={() => setShowNew(false)} />}
      {editing && (
        <EditProject
          proj={projects.find((x) => x.id === editing.id) ?? editing}
          projects={projects}
          onClose={() => setEditing(null)}
        />
      )}
      {sharing && (
        <ShareProject
          proj={projects.find((x) => x.id === sharing.id) ?? sharing}
          myEmail={myEmail}
          onClose={() => setSharing(null)}
        />
      )}
    </div>
  );
}

function NewProject({ uid, email, onClose }) {
  const [name, setName] = useState("");
  const [video, setVideo] = useState(null);
  const [transcript, setTranscript] = useState(null);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    let pid;
    try {
      const parsed = parseTranscript(JSON.parse(await transcript.text()));
      pid = doc(collection(db, "projects")).id;
      const safe = video.name.replace(/[^\w.\-]+/g, "_");
      const videoPath = `users/${uid}/projects/${pid}/${safe}`;
      const pRef = doc(db, "projects", pid);

      await setDoc(pRef, {
        ownerId: uid,
        ownerEmail: email,
        sharedWith: [],
        name: name.trim() || video.name,
        videoName: video.name,
        videoPath,
        transcriptName: transcript.name,
        duration: parsed.duration,
        segmentCount: parsed.segments.length,
        status: "uploading",
        createdAt: serverTimestamp(),
      });
      await setDoc(doc(db, "projects", pid, "transcript", "main"), {
        segments: parsed.segments,
        speakers: parsed.speakers,
      });

      const task = uploadBytesResumable(ref(storage, videoPath), video, { contentType: video.type || "video/mp4" });
      setProgress(0);
      await new Promise((resolve, reject) => {
        task.on("state_changed", (s) => setProgress(s.bytesTransferred / s.totalBytes), reject, resolve);
      });
      // Thumbnail is best-effort: never fail the upload because of it.
      try {
        const blob = await makeThumbnail(video);
        if (blob) {
          const thumbPath = `users/${uid}/projects/${pid}/thumb.jpg`;
          await uploadBytes(ref(storage, thumbPath), blob, { contentType: "image/jpeg" });
          await updateDoc(pRef, { thumbPath });
        }
      } catch { /* no thumbnail */ }

      await updateDoc(pRef, { status: "ready" });
      onClose();
    } catch (err) {
      setError(err.message || String(err));
      setProgress(null);
      if (pid) updateDoc(doc(db, "projects", pid), { status: "error" }).catch(() => {});
    }
  };

  const busy = progress !== null;
  return (
    <div className="modal">
      <form className="card" onSubmit={submit}>
        <h2>New project</h2>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Interview Philipp" disabled={busy} /></label>
        <label>Video file<input type="file" accept="video/*" onChange={(e) => setVideo(e.target.files[0])} required disabled={busy} /></label>
        <label>Transcript (.json)<input type="file" accept=".json,application/json" onChange={(e) => setTranscript(e.target.files[0])} required disabled={busy} /></label>
        {busy && (
          <div>
            <progress value={progress} max="1" />
            <p className="small muted">Uploading video… {Math.round(progress * 100)}% — keep this tab open.</p>
          </div>
        )}
        {error && <p className="error">{error}</p>}
        <div className="row-actions">
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="primary" disabled={busy || !video || !transcript}>Upload</button>
        </div>
      </form>
    </div>
  );
}

function EditProject({ proj, projects, onClose }) {
  const [name, setName] = useState(proj.name);
  const [file, setFile] = useState(null);
  const [removeExisting, setRemoveExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const previewPath = removeExisting || !proj.thumbPath ? null : proj.thumbPath;

  const save = async (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) { setError("Name can't be empty."); return; }
    setError("");
    setBusy(true);
    try {
      const patch = { name: trimmed };
      if (file) {
        // Unique per-project path: duplicates share the old thumbnail file.
        const ext = (file.name.match(/\.[a-z0-9]+$/i) || [".jpg"])[0];
        const newPath = `users/${proj.ownerId}/projects/${proj.id}/thumb-${Date.now()}${ext}`;
        await uploadBytes(ref(storage, newPath), file, { contentType: file.type || "image/jpeg" });
        patch.thumbPath = newPath;
      } else if (removeExisting && proj.thumbPath) {
        patch.thumbPath = deleteField();
      }
      await updateDoc(doc(db, "projects", proj.id), patch);

      // Clean up the old thumbnail if no other project still references it.
      const old = proj.thumbPath;
      const stillNeeded = old && projects.some((x) => x.id !== proj.id && x.thumbPath === old);
      if (old && (file || removeExisting) && !stillNeeded) {
        try { await deleteObject(ref(storage, old)); } catch { /* already gone */ }
      }
      onClose();
    } catch (err) {
      setError(err.message || String(err));
      setBusy(false);
    }
  };

  return (
    <div className="modal">
      <form className="card" onSubmit={save}>
        <h2>Project settings</h2>
        <Thumb path={previewPath} />
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} disabled={busy} /></label>
        <label>
          Thumbnail
          <input type="file" accept="image/*" disabled={busy}
            onChange={(e) => { setFile(e.target.files[0] || null); setRemoveExisting(false); }} />
        </label>
        {proj.thumbPath && !file && (
          <button type="button" className="link" onClick={() => setRemoveExisting(!removeExisting)}>
            {removeExisting ? "Keep current thumbnail" : "Remove thumbnail"}
          </button>
        )}
        {error && <p className="error">{error}</p>}
        <div className="row-actions">
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="primary" disabled={busy}>Save</button>
        </div>
      </form>
    </div>
  );
}

// Sharing is referenced by email address, never by uid: the project simply
// shows up in the dashboard of whoever signs in with a listed address.
function ShareProject({ proj, myEmail, onClose }) {
  const [list, setList] = useState(proj.sharedWith ?? []);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Format and ownership checks, shared by "add" and "save" so the two can
  // never disagree about what counts as an address.
  const clean = (raw) => {
    const email = raw.trim().toLowerCase();
    if (!email) return { email: "" };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That doesn't look like an email address." };
    if (email === myEmail) return { error: "That's your own address — the project is already in your dashboard." };
    return { email };
  };

  const add = (e) => {
    e.preventDefault();
    const { email, error: msg } = clean(draft);
    if (msg) { setError(msg); return; }
    if (!email) return;
    if (list.includes(email)) { setError(`${email} is already on the list.`); return; }
    setError("");
    setList([...list, email]);
    setDraft("");
  };

  const save = async () => {
    // Fold in whatever is still typed in the box. This button used to write
    // `list` exactly as of the last render — which never contained an address
    // typed since — so sharing silently saved an empty list.
    const { email, error: msg } = clean(draft);
    if (msg) { setError(msg); return; }
    const next = email && !list.includes(email) ? [...list, email] : list;
    setBusy(true);
    setError("");
    try {
      // The whole array in one write: the security rules only ever let the
      // owner change `sharedWith`, and only when nothing else is touched.
      await updateDoc(doc(db, "projects", proj.id), { sharedWith: next });
      // A duplicate reuses the original project's video and thumbnail files,
      // and Storage authorizes those files by the project id in their path —
      // so the shared person can only load the video if that original is
      // shared too. Merge (never remove) so unsharing the duplicate leaves the
      // original's own sharing untouched. Best effort: if the original is gone
      // or owned by someone else, the duplicate itself is still shared.
      const ownerPid = ownerPidOf(proj.videoPath);
      if (ownerPid && ownerPid !== proj.id) {
        try {
          const ownerRef = doc(db, "projects", ownerPid);
          const ownerSnap = await getDoc(ownerRef);
          if (ownerSnap.exists()) {
            const cur = ownerSnap.data().sharedWith ?? [];
            await updateDoc(ownerRef, { sharedWith: [...new Set([...cur, ...next])] });
          }
        } catch { /* original gone or not ours to share */ }
      }
      onClose();
    } catch (err) {
      setError(err.message || String(err));
      setBusy(false);
    }
  };

  return (
    <div className="modal">
      <form className="card" onSubmit={add}>
        <h2>Share “{proj.name}”</h2>
        <p className="small muted">
          Add an email address and the project appears in that person&apos;s dashboard.
          No invitation is sent — they only need an account with this address.
        </p>
        <label>
          Email address
          <input
            type="text"
            inputMode="email"
            autoComplete="off"
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setError(""); }}
            placeholder="name@example.com"
            disabled={busy}
          />
        </label>
        {list.length > 0 && (
          <ul className="share-list">
            {list.map((email) => (
              <li className="share-row" key={email}>
                <span>{email}</span>
                <button
                  type="button"
                  className="icon-btn danger"
                  onClick={() => setList(list.filter((x) => x !== email))}
                  title={`Remove ${email}`}
                  aria-label={`Remove ${email}`}
                  disabled={busy}
                >
                  <Icon name="x" size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="small muted">
          Only one person can change a project at a time. While somebody else has it
          open the editor is read-only, and it unlocks by itself once they leave.
        </p>
        {error && <p className="error">{error}</p>}
        <div className="row-actions">
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
          {/* type="button", not the default "submit": the form's submit is
              "add this address to the list", which is a different action. */}
          <button type="button" className="primary" onClick={save} disabled={busy}>Share</button>
        </div>
      </form>
    </div>
  );
}
