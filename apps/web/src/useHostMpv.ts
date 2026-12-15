import { SYNC_HARD_SEC, SYNC_PAUSE_EPS_SEC, estimateTargetTime, isStaleSeq } from "@muvis/sync";
import { useEffect, useRef, useState } from "react";
import type { Playback } from "./useRoom";

const NATIVE_KEY = "muvis-host-player";
const PASS_KEY = "muvis-mpv-passthrough";

export type MpvUi = {
  time: number;
  paused: boolean;
  duration: number;
};

type Args = {
  itemId: string;
  episodeId?: string;
  streamPath: string;
  canControl: boolean;
  memberId: string | null;
  roomPaused: boolean;
  playback: Playback | null;
  clockOffsetMs: number;
  audioIndex: number | null;
  subtitleName: string | null;
  imageSub: boolean;
  onHostState: (playing: boolean, time: number) => void;
};

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    /* private mode */
  }
}

export function useHostMpv({
  itemId,
  episodeId,
  streamPath,
  canControl,
  memberId,
  roomPaused,
  playback,
  clockOffsetMs,
  audioIndex,
  subtitleName,
  imageSub,
  onHostState,
}: Args) {
  const electron = Boolean(window.muvis?.mpv);
  const [ready, setReady] = useState(!electron);
  const [available, setAvailable] = useState(false);
  const [wantNative, setWantNativeState] = useState(() => readFlag(NATIVE_KEY));
  const [passthrough, setPassthroughState] = useState(() => readFlag(PASS_KEY));
  const [broken, setBroken] = useState<string | null>(null);
  const [embedded, setEmbedded] = useState(true);
  const [ui, setUi] = useState<MpvUi>({ time: 0, paused: true, duration: 0 });
  const [scrub, setScrub] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const applying = useRef(false);
  const bootstrapped = useRef(false);
  const lastSeq = useRef(0);
  const timeRef = useRef(0);
  const pausedRef = useRef(true);
  const lastEmit = useRef(0);
  const playbackRef = useRef(playback);
  const roomPausedRef = useRef(roomPaused);
  const clockRef = useRef(clockOffsetMs);
  const onHostStateRef = useRef(onHostState);
  playbackRef.current = playback;
  roomPausedRef.current = roomPaused;
  clockRef.current = clockOffsetMs;
  onHostStateRef.current = onHostState;

  const canNative = electron && available && canControl && Boolean(streamPath) && Boolean(itemId);
  const active = canNative && (wantNative || imageSub) && !broken;

  useEffect(() => {
    if (!window.muvis?.mpv) return;
    let cancel = false;
    window.muvis.mpv
      .status()
      .then((body) => {
        if (cancel) return;
        setAvailable(Boolean(body?.available));
        setReady(true);
      })
      .catch(() => {
        if (!cancel) {
          setAvailable(false);
          setReady(true);
        }
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    setBroken(null);
    bootstrapped.current = false;
    lastSeq.current = 0;
    timeRef.current = 0;
  }, [episodeId, itemId]);

  useEffect(() => {
    return () => {
      void window.muvis?.mpv?.close();
    };
  }, []);

  useEffect(() => {
    const mpv = window.muvis?.mpv;
    if (!mpv) return;
    if (!active) {
      void mpv.close();
      return;
    }
    let cancel = false;
    const snap = playbackRef.current;
    const target = snap
      ? estimateTargetTime(snap.time, snap.playing, snap.updatedAt, clockRef.current, snap.playAt)
      : 0;
    const time = timeRef.current > 0.4 ? timeRef.current : target;
    const playing = !roomPausedRef.current && (snap ? snap.playing : false);
    void mpv
      .open({
        itemId,
        episodeId: episodeId || "",
        audioIndex,
        subtitle: subtitleName || "off",
        passthrough,
        playing,
        time,
      })
      .then((result) => {
        if (cancel) return;
        if (!result?.ok) {
          setBroken(result?.error || "No se pudo abrir mpv");
          setEmbedded(false);
          return;
        }
        setEmbedded(result.embedded !== false);
      })
      .catch(() => {
        if (!cancel) setBroken("No se pudo abrir mpv");
      });
    return () => {
      cancel = true;
    };
  }, [active, audioIndex, episodeId, itemId, passthrough, subtitleName]);

  useEffect(() => {
    const mpv = window.muvis?.mpv;
    if (!mpv || !active) return;
    return mpv.onState((state) => {
      const time = state.time || 0;
      const paused = Boolean(state.paused);
      const pauseChanged = paused !== pausedRef.current;
      timeRef.current = time;
      pausedRef.current = paused;
      setUi({ time, paused, duration: state.duration || 0 });
      if (state.error) setBroken(state.error);
      if (!canControl || applying.current) return;
      const now = Date.now();
      if (pauseChanged || (!paused && now - lastEmit.current > 4000)) {
        lastEmit.current = now;
        onHostStateRef.current(!paused, time);
      }
    });
  }, [active, canControl]);

  useEffect(() => {
    if (!active || !playback || !streamPath) return;
    if (isStaleSeq(playback.seq, lastSeq.current)) return;
    const forceOnce = !bootstrapped.current;
    const follow = forceOnce || !canControl || roomPaused || playback.from === "room";
    if (!follow) {
      if (typeof playback.seq === "number") lastSeq.current = playback.seq;
      return;
    }
    if (canControl && playback.from === memberId && !roomPaused && !forceOnce) return;
    bootstrapped.current = true;
    if (typeof playback.seq === "number") lastSeq.current = playback.seq;
    const target = estimateTargetTime(
      playback.time,
      playback.playing,
      playback.updatedAt,
      clockOffsetMs,
      playback.playAt
    );
    const delta = target - timeRef.current;
    const seek = !playback.playing ? Math.abs(delta) > SYNC_PAUSE_EPS_SEC : Math.abs(delta) >= SYNC_HARD_SEC;
    applying.current = true;
    void window.muvis?.mpv
      ?.command({
        pause: roomPaused || !playback.playing,
        ...(seek ? { time: target } : {}),
      })
      .finally(() => {
        window.setTimeout(() => {
          applying.current = false;
        }, 350);
      });
  }, [active, canControl, clockOffsetMs, memberId, playback, roomPaused, streamPath]);

  useEffect(() => {
    const mpv = window.muvis?.mpv;
    const el = stageRef.current;
    if (!mpv || !active || !el) return;
    let last = "";
    const send = () => {
      const rect = el.getBoundingClientRect();
      const key = `${Math.round(rect.x)}|${Math.round(rect.y)}|${Math.round(rect.width)}|${Math.round(rect.height)}`;
      if (key === last) return;
      last = key;
      void mpv.setBounds({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        dpr: window.devicePixelRatio || 1,
      });
    };
    send();
    const obs = new ResizeObserver(send);
    obs.observe(el);
    window.addEventListener("resize", send);
    window.addEventListener("scroll", send, true);
    const timer = window.setInterval(send, 400);
    return () => {
      obs.disconnect();
      window.removeEventListener("resize", send);
      window.removeEventListener("scroll", send, true);
      window.clearInterval(timer);
    };
  }, [active, streamPath]);

  const setWantNative = (on: boolean) => {
    setWantNativeState(on);
    writeFlag(NATIVE_KEY, on);
    if (on) setBroken(null);
  };

  const setPassthrough = (on: boolean) => {
    setPassthroughState(on);
    writeFlag(PASS_KEY, on);
  };

  const togglePause = () => {
    if (!active) return;
    const nextPaused = !pausedRef.current;
    applying.current = true;
    pausedRef.current = nextPaused;
    void window.muvis?.mpv?.command({ pause: nextPaused }).finally(() => {
      window.setTimeout(() => {
        applying.current = false;
      }, 200);
    });
    onHostState(!nextPaused, timeRef.current);
  };

  const seek = (time: number) => {
    if (!active) return;
    applying.current = true;
    timeRef.current = time;
    setUi((prev) => ({ ...prev, time }));
    setScrub(null);
    void window.muvis?.mpv?.command({ time }).finally(() => {
      window.setTimeout(() => {
        applying.current = false;
      }, 200);
    });
    onHostState(!pausedRef.current, time);
  };

  return {
    ready,
    available,
    active,
    embedded,
    broken,
    wantNative,
    setWantNative,
    passthrough,
    setPassthrough,
    ui,
    scrub,
    setScrub,
    stageRef,
    togglePause,
    seek,
  };
}
