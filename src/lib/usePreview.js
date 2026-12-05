import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// Plays the edit in the browser: jumps through the kept ranges of the SOURCE
// video using seeks. Nothing is rendered; it is a live "virtual" playback.
export function usePreview(videoRef, ranges) {
  const [playing, setPlaying] = useState(false);
  const [activeId, setActiveId] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const idx = useRef(0);
  const raf = useRef(0);
  const rangesRef = useRef(ranges);
  rangesRef.current = ranges;

  const { offsets, total } = useMemo(() => {
    let acc = 0;
    const offsets = ranges.map((r) => {
      const o = acc;
      acc += r.end - r.start;
      return o;
    });
    return { offsets, total: acc };
  }, [ranges]);
  const offsetsRef = useRef(offsets);
  offsetsRef.current = offsets;

  const stop = useCallback(() => {
    cancelAnimationFrame(raf.current);
    videoRef.current?.pause();
    setPlaying(false);
  }, [videoRef]);

  const tick = useRef();
  tick.current = () => {
    const v = videoRef.current;
    const rs = rangesRef.current;
    if (!v) return;
    let r = rs[idx.current];
    if (!r) return stop();
    const t = v.currentTime;
    if (t >= r.end - 0.02) {
      idx.current += 1;
      r = rs[idx.current];
      if (!r) {
        stop();
        setActiveId(null);
        setElapsed(0);
        return;
      }
      v.currentTime = r.start;
    } else {
      const seg = r.segs.find((s) => t >= s.start && t < s.end) ?? r.segs[0];
      setActiveId(seg.id);
      setElapsed(offsetsRef.current[idx.current] + Math.max(0, t - r.start));
    }
    raf.current = requestAnimationFrame(() => tick.current());
  };

  const play = useCallback(
    (fromId) => {
      const v = videoRef.current;
      const rs = rangesRef.current;
      if (!v || !rs.length) return;
      let i = 0;
      let t = rs[0].start;
      if (fromId != null) {
        for (let k = 0; k < rs.length; k++) {
          const s = rs[k].segs.find((x) => x.id === fromId);
          if (s) {
            i = k;
            t = s.start;
            break;
          }
        }
      }
      idx.current = i;
      v.currentTime = t;
      v.play().catch(() => {});
      setPlaying(true);
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => tick.current());
    },
    [videoRef]
  );

  const toggle = useCallback(() => {
    if (playing) stop();
    else play(activeId);
  }, [playing, activeId, play, stop]);

  // Editing while playing: stop (the ranges just changed under us).
  useEffect(() => {
    stop();
  }, [ranges, stop]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  return { playing, activeId, elapsed, total, play, toggle, stop };
}
