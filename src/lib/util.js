// mm:ss or h:mm:ss
export function fmt(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${m}:${sec}` : `${m}:${sec}`;
}

// Premiere Pro timecode format: HH:MM:SS (zero-padded hours)
export function fmtPremiere(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = String(Math.floor(s / 3600)).padStart(2, "0");
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const sec = String(s % 60).padStart(2, "0");
  return `${h}:${m}:${sec}`;
}

// Validate + normalise an uploaded transcript JSON.
// Segment id === array index (sorted by start), so ids stay stable.
export function parseTranscript(data) {
  if (!data || !Array.isArray(data.segments) || !data.segments.length)
    throw new Error("No 'segments' array found in the transcript file.");
  const segments = data.segments
    .map((s) => ({
      start: Number(s.start),
      end: Number(s.end),
      text: String(s.text ?? "").trim(),
      speaker: String(s.speaker ?? ""),
    }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
    .sort((a, b) => a.start - b.start)
    .map((s, i) => ({ id: i, ...s }));
  if (!segments.length) throw new Error("No valid segments (each needs start, end, text).");
  const speakers = Array.isArray(data.speakers)
    ? data.speakers.map((x) => ({ id: String(x.id), label: String(x.label ?? x.id), name: x.name ?? null }))
    : [];
  return {
    segments,
    speakers,
    duration: Number(data.duration) || segments[segments.length - 1].end,
  };
}

// Capture a frame from a video file as a JPEG blob (for project thumbnails).
// Seeks to ~1s (or 10% in for short clips); resolves with null if the
// browser can't decode the video.
export function makeThumbnail(videoFile, maxWidth = 480) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(videoFile);
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    const cleanup = (result) => { URL.revokeObjectURL(url); resolve(result); };
    v.onerror = () => cleanup(null);
    v.onloadeddata = () => {
      const d = Number.isFinite(v.duration) ? v.duration : 0;
      v.currentTime = d > 0 ? Math.min(1, d * 0.1) : 0;
    };
    v.onseeked = () => {
      try {
        const w = Math.min(maxWidth, v.videoWidth || maxWidth);
        const h = Math.round((w * (v.videoHeight || 9)) / (v.videoWidth || 16));
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d").drawImage(v, 0, 0, w, h);
        c.toBlob((b) => cleanup(b), "image/jpeg", 0.72);
      } catch {
        cleanup(null);
      }
    };
    v.src = url;
  });
}

// Turn the ordered list of kept segment ids into playable/renderable ranges.
// Neighbouring segments that are contiguous in the source are merged
// (avoids pointless seeks in the preview and tiny glitches in a render).
export function buildRanges(order, segs) {
  const out = [];
  for (const id of order) {
    const s = segs[id];
    if (!s) continue;
    const last = out[out.length - 1];
    if (last && s.start >= last.start && Math.abs(s.start - last.end) <= 0.05) {
      last.end = Math.max(last.end, s.end);
      last.segs.push(s);
    } else {
      out.push({ start: s.start, end: s.end, segs: [s] });
    }
  }
  return out;
}