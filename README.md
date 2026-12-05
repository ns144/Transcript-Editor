# Transcript Editor (MVP)

React + Vite + Firebase (Auth, Firestore, Storage) + dnd-kit.

## Features

- Email/password and Google login
- Dashboard: one project per video; upload video + transcript JSON
- Editor: segments in rows (timestamp left, text right), drag & drop reorder,
  delete/restore, "move to position", undo, autosave, 100 rows per page
- Live preview of the edit in the browser (seeks through the kept time ranges)
- "Export edit (JSON)": the final list of source time ranges (input for a renderer)
- Sharing: hand a project to another user by email address — it shows up in
  their dashboard, tagged with who shared it
- One editor at a time: an edit lock per project, enforced by the security
  rules, that frees itself when the holder leaves

## Setup

1. Create a Firebase project at https://console.firebase.google.com
2. **Upgrade to the Blaze plan** (Cloud Storage for Firebase requires it; free quotas still apply).
3. Enable Authentication → Email/Password and Google.
4. Create a Firestore database and a Storage bucket (choose an EU location, e.g. europe-west3).
5. Project settings → Your apps → Web app → copy the config into `.env` (see `.env.example`).
6. Deploy the security rules:
   ```
   npm i -g firebase-tools && firebase login
   firebase use --add
   firebase deploy --only firestore:rules,storage
   ```
7. `npm install && npm run dev`

Hosting (optional): `npm run build && firebase deploy --only hosting`

## Transcript format

```json
{
  "duration": 2145.6,
  "segments": [{ "start": 0, "end": 2, "text": "…", "speaker": "S01" }],
  "speakers": [{ "id": "S01", "label": "Speaker 1", "name": null }]
}
```

## Data model

- `projects/{id}` – ownerId, ownerEmail, sharedWith (lower-cased email addresses),
  name, videoPath, thumbPath, duration, segmentCount, keptCount, status, `disabled`
  (segment ids skipped in the render) and `edit` (ordered array of kept segment ids)
- `projects/{id}/transcript/main` – normalised segments (id = index) + speakers (1 MB Firestore doc limit ≈ several hours of transcript)
- `projects/{id}/lock/state` – the edit lock: `{ uid, email, at, expiresAt }`
- Storage: `users/{uid}/projects/{id}/<video>`

The original transcript is never modified; an edit is just the ordered list of segment ids.

## Sharing and the edit lock

Share a project from its card in the dashboard (the share icon) by typing an
email address. Nothing is sent: the project appears in that person's dashboard
as soon as they sign in with it, tagged "Shared by …". Access is decided by the
verified email in the Firebase Auth token — the client cannot claim an address
it does not have — so a mistyped address grants nothing and simply never shows
up. Only the owner can share, rename, duplicate or delete; a shared card
offers "Open editor" and nothing else.

A project can only be **changed by one person at a time**. Opening the editor
takes the edit lock, which:

- is refreshed every 45 s while the tab is open and expires 120 s after the
  last refresh, so a closed tab, a crash or a lost connection frees the project
  again without anybody having to release it;
- is enforced by the security rules, not just by the UI: while the lock is held,
  writes to the project and its transcript are rejected, so two browsers can
  never drift apart.

The other person still sees the live transcript and can play the edit; the
editor is read-only and offers **Take over editing**, which succeeds as soon as
the holder's lock has expired and says so while it hasn't. Project settings —
name, thumbnail, sharing — stay editable by the owner meanwhile.

## Known MVP limits

- Drag & drop works within a page; use the `#n` button on a row to move a segment to any position (also across pages).
- Preview seeks inside the original video, so cuts can stall briefly on large files (a 720p proxy would fix that).
- Timestamps in the sample are whole seconds → cuts are accurate to about ±1 s.
- Sharing has no invitation step: an address only works once that person has a
  Firebase account with it, and the app has no way to check whether one exists.
- Export/rendering is not included yet.
