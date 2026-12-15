import type { MediaTracks, TrackChoiceSource } from "@muvis/protocol";
import {
  SYNC_HARD_SEC,
  SYNC_PAUSE_EPS_SEC,
  computePlaybackRate,
  estimateTargetTime,
  isStaleSeq,
} from "@muvis/sync";
import Hls from "hls.js";
import { useEffect, useRef, useState } from "react";
import { useHostMpv } from "./useHostMpv";
import type { Playback } from "./useRoom";

const CLIENT_KEY = "muvis-hls-client";
const PREFS_KEY = "muvis-prefs-client";

let memoryClient = "";

function hlsClientId(): string {
  let id = sessionStorage.getItem(CLIENT_KEY);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(CLIENT_KEY, id);
  }
  return id;
}

function prefsClientId(): string {
  try {
    let id = localStorage.getItem(PREFS_KEY);
    if (!id || !/^[A-Za-z0-9-]{8,80}$/.test(id)) {
      id = crypto.randomUUID();
      localStorage.setItem(PREFS_KEY, id);
    }
    return id;
  } catch {
    if (!memoryClient) memoryClient = crypto.randomUUID();
    return memoryClient;
  }
}

function withStreamToken(streamPath: string, token: string | null): string {
  if (!streamPath || !token) return streamPath;
  const join = streamPath.includes("?") ? "&" : "?";
  return `${streamPath}${join}token=${encodeURIComponent(token)}`;
}

function mediaKeyOf(itemId: string, episodeId?: string): string {
  return `${itemId}:${episodeId || ""}`;
}

function audioIndexFromUrl(url: string): number | null {
  const match = /\/audio\/(\d+)\//.exec(url);
  return match ? Number(match[1]) : null;
}

/** Switch the HLS audio rendition inside the current quality group. Does not reload the video playlist. */
function applyHlsAudio(hls: Hls, index: number): void {
  const current = hls.audioTracks[hls.audioTrack];
  if (current && audioIndexFromUrl(current.url) === index) return;
  const match =
    hls.audioTracks.find((track) => audioIndexFromUrl(track.url) === index) ||
    hls.allAudioTracks.find((track) => audioIndexFromUrl(track.url) === index);
  if (!match) return;
  const option: { lang?: string; name?: string; groupId?: string } = {};
  if (match.lang) option.lang = match.lang;
  if (match.name) option.name = match.name;
  if (match.groupId) option.groupId = match.groupId;
  const selected = hls.setAudioOption(option);
  if (selected && audioIndexFromUrl(selected.url) === index) return;
  const groupIndex = hls.audioTracks.findIndex((track) => audioIndexFromUrl(track.url) === index);
  if (groupIndex >= 0) hls.audioTrack = groupIndex;
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const whole = Math.floor(sec);
  const s = whole % 60;
  const m = Math.floor(whole / 60) % 60;
  const h = Math.floor(whole / 3600);
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

function sourceLabel(source: TrackChoiceSource, scope: "series" | "movie"): string {
  if (source === "preference") return scope === "series" ? "preferencia de la serie" : "preferencia de la película";
  if (source === "global") return "default global";
  return "default del archivo";
}

function clearSubs(video: HTMLVideoElement): void {
  for (const el of [...video.querySelectorAll("track")]) el.remove();
  for (let i = 0; i < video.textTracks.length; i++) video.textTracks[i].mode = "disabled";
}

type PickState<T> = { key: string; value: T };

type TheaterChrome = {
  subtitle?: string;
  partyActive?: boolean;
  onBack?: () => void;
  onStartParty?: () => void;
  showNextEpisode?: boolean;
  onNextEpisode?: () => void;
  showSkipIntro?: boolean;
  onSkipIntro?: () => void;
};

type Props = {
  itemId: string;
  episodeId?: string;
  streamPath: string;
  streamToken: string | null;
  directPlay: boolean;
  title?: string;
  canControl: boolean;
  memberId: string | null;
  roomPaused: boolean;
  playback: Playback | null;
  clockOffsetMs: number;
  onHostState: (playing: boolean, time: number) => void;
  onBuffering: (buffering: boolean) => void;
  /** Fullscreen streaming chrome (mockup). Default keeps legacy room UI. */
  theater?: boolean;
  chrome?: TheaterChrome;
};

export function Player({
  itemId,
  episodeId,
  streamPath,
  streamToken,
  directPlay,
  title,
  canControl,
  memberId,
  roomPaused,
  playback,
  clockOffsetMs,
  onHostState,
  onBuffering,
  theater = false,
  chrome,
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const applying = useRef(false);
  const lastSeq = useRef(0);
  const bootstrapped = useRef(false);
  const buffering = useRef(false);
  const bufferTimer = useRef<number | null>(null);
  const canControlRef = useRef(canControl);
  const onHostStateRef = useRef(onHostState);
  const onBufferingRef = useRef(onBuffering);
  const [needGesture, setNeedGesture] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);
  const [transcoderWarmup, setTranscoderWarmup] = useState(false);
  const transcoderWarmupRef = useRef(false);
  const [mediaGen, setMediaGen] = useState(0);
  const [hlsReady, setHlsReady] = useState(0);
  const [tracks, setTracks] = useState<MediaTracks | null>(null);
  const [tracksError, setTracksError] = useState(false);
  const [audioPick, setAudioPick] = useState<PickState<number | null>>({ key: "", value: null });
  const [subPick, setSubPick] = useState<PickState<string | null>>({ key: "", value: null });
  const [audioSource, setAudioSource] = useState<TrackChoiceSource>("default");
  const [subSource, setSubSource] = useState<TrackChoiceSource>("default");
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [uiTime, setUiTime] = useState(0);
  const [uiDuration, setUiDuration] = useState(0);
  const [uiPaused, setUiPaused] = useState(true);
  const [uiMuted, setUiMuted] = useState(false);
  const [uiVolume, setUiVolume] = useState(1);
  const [skipHidden, setSkipHidden] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [subMenuOpen, setSubMenuOpen] = useState(false);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const mediaKey = mediaKeyOf(itemId, episodeId);
  canControlRef.current = canControl;
  onHostStateRef.current = onHostState;
  onBufferingRef.current = onBuffering;
  const pickedSub = tracks?.subtitles.find((item) => item.name === subPick.value) || null;
  const imageSub = Boolean(subPick.key === mediaKey && pickedSub && !pickedSub.browserSupported);
  const host = useHostMpv({
    itemId,
    episodeId,
    streamPath,
    canControl,
    memberId,
    roomPaused,
    playback,
    clockOffsetMs,
    audioIndex: audioPick.key === mediaKey ? audioPick.value : null,
    subtitleName: subPick.key === mediaKey ? subPick.value : null,
    imageSub,
    onHostState,
  });

  useEffect(() => {
    setTracks(null);
    setTracksError(false);
    setAudioPick({ key: mediaKey, value: null });
    setSubPick({ key: mediaKey, value: null });
    setAudioSource("default");
    setSubSource("default");
    setSaveNote(null);
    setSkipHidden(false);
    setUiTime(0);
    setUiDuration(0);
    if (!itemId) return;
    if (!streamToken && !theater) return;
    const ctrl = new AbortController();
    const query = new URLSearchParams({ clientId: prefsClientId() });
    if (episodeId) query.set("episodeId", episodeId);
    const headers: Record<string, string> = {};
    if (streamToken) headers["X-Stream-Token"] = streamToken;
    fetch(`/api/media/${encodeURIComponent(itemId)}/tracks?${query}`, {
      headers,
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? (res.json() as Promise<MediaTracks>) : null))
      .then((body) => {
        if (ctrl.signal.aborted) return;
        if (!body) {
          setTracksError(true);
          return;
        }
        setTracks(body);
        setAudioPick({ key: mediaKey, value: body.selected.audioIndex });
        setSubPick({ key: mediaKey, value: body.selected.subtitleName });
        setAudioSource(body.selected.audioSource);
        setSubSource(body.selected.subSource);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setTracksError(true);
      });
    return () => ctrl.abort();
  }, [episodeId, itemId, mediaKey, streamToken, theater]);

  const streamTokenRef = useRef(streamToken);
  streamTokenRef.current = streamToken;

  useEffect(() => {
    bootstrapped.current = false;
    lastSeq.current = 0;
    setPlayError(null);
    setNeedGesture(false);
    const video = videoRef.current;
    const src = withStreamToken(streamPath, streamTokenRef.current);
    if (!video || !src || !host.ready) return;
    if (host.active) {
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.removeAttribute("src");
      video.load();
      return;
    }

    const tryAutoplay = () => {
      void video.play().then(
        () => setNeedGesture(false),
        () => {
          // Theater: chrome play button is enough; never block UI with a full-screen gesture layer.
          if (!theater) setNeedGesture(true);
        }
      );
    };

    if (directPlay || !streamPath.includes("/api/hls/")) {
      video.src = src;
      video.addEventListener("loadeddata", tryAutoplay, { once: true });
      return () => video.removeEventListener("loadeddata", tryAutoplay);
    }

    if (!Hls.isSupported()) {
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = src;
        video.addEventListener("loadeddata", tryAutoplay, { once: true });
        return () => video.removeEventListener("loadeddata", tryAutoplay);
      }
      setPlayError("Este browser no reproduce HLS.");
      return;
    }

    // Never race the first HLS request against a cold transcoder start.
    transcoderWarmupRef.current = true;
    setTranscoderWarmup(true);
    setPlayError(null);

    let cancelled = false;
    let pollTimer: number | null = null;
    let retryTimer: number | null = null;
    let hls: Hls | null = null;
    let sourceLoaded = false;
    let unavailableStreak = 0;
    const warmupStartedAt = Date.now();

    const destroyHls = () => {
      if (hls) {
        hls.destroy();
        hls = null;
      }
      hlsRef.current = null;
      sourceLoaded = false;
    };

    const attachHls = () => {
      if (cancelled || sourceLoaded) return;
      sourceLoaded = true;
      hls = new Hls({
        startPosition: 0,
        xhrSetup: (xhr) => {
          xhr.setRequestHeader("X-CLIENT-ID", hlsClientId());
          const token = streamTokenRef.current;
          if (token) xhr.setRequestHeader("X-Stream-Token", token);
        },
      });
      hlsRef.current = hls;
      const bump = () => setHlsReady((n) => n + 1);
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setMediaGen((n) => n + 1);
        bump();
        setTranscoderWarmup(false);
        transcoderWarmupRef.current = false;
        setPlayError(null);
        tryAutoplay();
      });
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, bump);
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        // Still warming up, or brief blip: keep waiting and reload — never flash a hard error yet.
        if (transcoderWarmupRef.current || Date.now() - warmupStartedAt < 180_000) {
          setPlayError(null);
          setTranscoderWarmup(true);
          transcoderWarmupRef.current = true;
          destroyHls();
          if (retryTimer != null) window.clearTimeout(retryTimer);
          retryTimer = window.setTimeout(() => {
            if (cancelled) return;
            void fetch("/api/health")
              .then((res) => res.json())
              .then((body: { transcoder?: boolean; transcoderPhase?: string }) => {
                if (cancelled) return;
                if (body.transcoder || body.transcoderPhase === "ready") attachHls();
              })
              .catch(() => {
                /* poll loop will attach when ready */
              });
          }, 2000);
          return;
        }
        setPlayError("No se pudo transcodificar. Cerrá y volvé a abrir Muvis Party.");
      });
    };

    const poll = () => {
      void fetch("/api/health")
        .then((res) => res.json())
        .then((body: { transcoder?: boolean; transcoderPhase?: string }) => {
          if (cancelled) return;
          const ready = Boolean(body.transcoder) || body.transcoderPhase === "ready";
          const unavailable = body.transcoderPhase === "unavailable";
          if (ready) {
            unavailableStreak = 0;
            transcoderWarmupRef.current = false;
            setTranscoderWarmup(false);
            setPlayError(null);
            attachHls();
            return;
          }
          if (unavailable) {
            unavailableStreak += 1;
            // Give cold start a few polls before declaring failure.
            if (unavailableStreak >= 5 || Date.now() - warmupStartedAt > 180_000) {
              transcoderWarmupRef.current = false;
              setTranscoderWarmup(false);
              setPlayError("No se pudo preparar el transcoder. Cerrá y volvé a abrir Muvis Party.");
            }
            return;
          }
          unavailableStreak = 0;
          transcoderWarmupRef.current = true;
          setTranscoderWarmup(true);
        })
        .catch(() => {
          /* keep warming up while health is unreachable */
        });
    };
    poll();
    pollTimer = window.setInterval(poll, 1500);

    return () => {
      cancelled = true;
      if (pollTimer != null) window.clearInterval(pollTimer);
      if (retryTimer != null) window.clearTimeout(retryTimer);
      destroyHls();
    };
    // Intentionally omit streamToken: Empezar Party must not tear down a healthy stream.
  }, [directPlay, host.active, host.ready, streamPath, theater]);

  useEffect(() => {
    const hls = hlsRef.current;
    if (host.active || !hls || audioPick.key !== mediaKey || audioPick.value == null) return;
    applyHlsAudio(hls, audioPick.value);
  }, [audioPick, hlsReady, host.active, mediaKey]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || host.active) return;
    clearSubs(video);
    if (subPick.key !== mediaKey || !subPick.value || !itemId) return;
    if (!streamToken && !theater) return;
    const sub = tracks?.subtitles.find((item) => item.name === subPick.value);
    if (sub && !sub.browserSupported) return;
    const query = new URLSearchParams({ format: "vtt" });
    if (streamToken) query.set("token", streamToken);
    if (episodeId) query.set("episodeId", episodeId);
    const el = document.createElement("track");
    el.kind = "subtitles";
    el.label = sub?.label || "Subtítulos";
    if (sub?.language) el.srclang = sub.language;
    el.src = `/api/media/${encodeURIComponent(itemId)}/subtitle/${encodeURIComponent(subPick.value)}?${query}`;
    el.default = true;
    const show = () => {
      el.track.mode = "showing";
    };
    el.addEventListener("load", show);
    video.appendChild(el);
    return () => {
      el.removeEventListener("load", show);
      el.remove();
    };
  }, [episodeId, host.active, itemId, mediaKey, streamToken, subPick, tracks, theater]);

  useEffect(() => {
    if (!theater) return;
    const video = videoRef.current;
    if (!video || host.active) return;
    const tick = () => {
      setUiTime(video.currentTime || 0);
      setUiDuration(video.duration || 0);
      setUiPaused(video.paused);
      setUiMuted(video.muted);
      setUiVolume(video.volume);
    };
    tick();
    video.addEventListener("timeupdate", tick);
    video.addEventListener("durationchange", tick);
    video.addEventListener("play", tick);
    video.addEventListener("pause", tick);
    video.addEventListener("volumechange", tick);
    const id = window.setInterval(tick, 500);
    return () => {
      video.removeEventListener("timeupdate", tick);
      video.removeEventListener("durationchange", tick);
      video.removeEventListener("play", tick);
      video.removeEventListener("pause", tick);
      video.removeEventListener("volumechange", tick);
      window.clearInterval(id);
    };
  }, [theater, host.active, streamPath, mediaGen]);

  const bumpChrome = () => {
    setChromeVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      setAudioMenuOpen(false);
      setSubMenuOpen(false);
      setChromeVisible(false);
    }, 3000);
  };

  useEffect(() => {
    if (!theater) return;
    bumpChrome();
    const onMove = () => bumpChrome();
    const onKey = (ev: KeyboardEvent) => {
      bumpChrome();
      const video = videoRef.current;
      if (!video || host.active) return;
      if (ev.key === "ArrowUp") {
        ev.preventDefault();
        video.volume = Math.min(1, (video.volume || 0) + 0.05);
        video.muted = false;
      } else if (ev.key === "ArrowDown") {
        ev.preventDefault();
        video.volume = Math.max(0, (video.volume || 0) - 0.05);
      } else if (ev.key === " " || ev.key === "k") {
        if ((ev.target as HTMLElement)?.tagName === "INPUT" || (ev.target as HTMLElement)?.tagName === "TEXTAREA") {
          return;
        }
        ev.preventDefault();
        if (!canControlRef.current) return;
        if (video.paused) void video.play().catch(() => undefined);
        else video.pause();
      } else if (ev.key === "m") {
        video.muted = !video.muted;
      } else if (ev.key === "f") {
        void toggleFullscreenRef.current();
      } else if (ev.key === "Escape") {
        setAudioMenuOpen(false);
        setSubMenuOpen(false);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("keydown", onKey);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [theater, host.active]);

  const toggleFullscreenRef = useRef(async () => {});

  useEffect(() => {
    const video = videoRef.current;
    if (host.active || !video || !playback || !streamPath) return;
    if (isStaleSeq(playback.seq, lastSeq.current)) return;

    const forceOnce = !bootstrapped.current;
    const follow = forceOnce || !canControlRef.current || roomPaused || playback.from === "room";
    if (!follow) {
      if (typeof playback.seq === "number") lastSeq.current = playback.seq;
      return;
    }
    if (canControlRef.current && playback.from === memberId && !roomPaused && !forceOnce) return;

    bootstrapped.current = true;
    if (typeof playback.seq === "number") lastSeq.current = playback.seq;

    const target = estimateTargetTime(
      playback.time,
      playback.playing,
      playback.updatedAt,
      clockOffsetMs,
      playback.playAt
    );
    const delta = target - (video.currentTime || 0);
    applying.current = true;
    if (!playback.playing) {
      if (!video.paused) video.pause();
      if (Math.abs(delta) > SYNC_PAUSE_EPS_SEC) video.currentTime = target;
      video.playbackRate = 1;
    } else {
      if (Math.abs(delta) >= SYNC_HARD_SEC) {
        video.currentTime = target;
        video.playbackRate = 1;
      } else {
        video.playbackRate = computePlaybackRate(delta, true);
      }
      if (video.paused) {
        void video.play().catch(() => setNeedGesture(true));
      }
    }
    queueMicrotask(() => {
      applying.current = false;
    });
  }, [host.active, playback, clockOffsetMs, streamPath, memberId, roomPaused, mediaGen]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || host.active) return;
    const emit = () => {
      if (!canControlRef.current || applying.current) return;
      onHostStateRef.current(!video.paused, video.currentTime || 0);
    };
    const setBuffering = (next: boolean) => {
      if (bufferTimer.current) {
        window.clearTimeout(bufferTimer.current);
        bufferTimer.current = null;
      }
      if (!next) {
        if (!buffering.current) return;
        buffering.current = false;
        onBufferingRef.current(false);
        return;
      }
      bufferTimer.current = window.setTimeout(() => {
        bufferTimer.current = null;
        if (buffering.current) return;
        buffering.current = true;
        onBufferingRef.current(true);
      }, 450);
    };
    const onPlay = () => {
      setNeedGesture(false);
      setBuffering(false);
      emit();
    };
    const onPause = () => emit();
    const onSeeked = () => emit();
    const onWaiting = () => setBuffering(true);
    const onPlaying = () => setBuffering(false);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    const heartbeat = window.setInterval(() => {
      if (!canControlRef.current || applying.current || !video || video.paused) return;
      onHostStateRef.current(true, video.currentTime || 0);
    }, 4000);
    return () => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      window.clearInterval(heartbeat);
      if (bufferTimer.current) window.clearTimeout(bufferTimer.current);
    };
  }, [host.active, streamPath]);

  const resume = () => {
    const video = videoRef.current;
    if (!video) return;
    setNeedGesture(false);
    void video.play().catch(() => setNeedGesture(true));
  };

  const savePref = (
    audioLang: string | null,
    subLang: string | "off" | null,
    preferForced: boolean,
    unlabeledAudio: boolean
  ) => {
    if (!itemId) return;
    if (!streamToken && !theater) return;
    if (audioLang == null && subLang == null) {
      setSaveNote("Esta pista no tiene idioma, así que no queda guardada para el próximo episodio.");
      return;
    }
    const query = episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : "";
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (streamToken) headers["X-Stream-Token"] = streamToken;
    void fetch(`/api/media/${encodeURIComponent(itemId)}/prefs${query}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        clientId: prefsClientId(),
        audioLang,
        subLang,
        preferForced,
      }),
    })
      .then((res) => {
        if (!res.ok) {
          setSaveNote("No se pudo guardar la preferencia.");
          return;
        }
        setSaveNote(
          unlabeledAudio ? "Esta pista de audio no tiene idioma, así que no queda guardada para el próximo episodio." : null
        );
        if (audioLang) setAudioSource("preference");
        if (subLang) setSubSource("preference");
      })
      .catch(() => {
        setSaveNote("No se pudo guardar la preferencia.");
      });
  };

  const currentSub = () => tracks?.subtitles.find((item) => item.name === subPick.value) || null;

  const onAudio = (index: number) => {
    setAudioPick({ key: mediaKey, value: index });
    const track = tracks?.audio.find((item) => item.index === index);
    const sub = currentSub();
    savePref(track?.language ?? null, subPick.value ? (sub?.language ?? null) : "off", Boolean(sub?.isForced), !track?.language);
  };

  const onSub = (name: string) => {
    const next = name === "off" ? null : name;
    setSubPick({ key: mediaKey, value: next });
    const sub = next ? tracks?.subtitles.find((item) => item.name === next) : null;
    const audio = tracks?.audio.find((item) => item.index === audioPick.value);
    savePref(audio?.language ?? null, next ? (sub?.language ?? null) : "off", Boolean(sub?.isForced), false);
  };

  const selectedSub = pickedSub && subPick.key === mediaKey ? pickedSub : null;
  const showMenus = Boolean(streamPath && tracks && (tracks.audio.length || tracks.subtitles.length));
  const theaterTime = host.active ? host.scrub ?? host.ui.time : uiTime;
  const theaterDuration = host.active ? host.ui.duration : uiDuration;
  const theaterPaused = host.active ? host.ui.paused : uiPaused;
  const showSkip = Boolean(chrome?.showSkipIntro && !skipHidden && theaterTime < 90);
  const scrubPct =
    theaterDuration > 0 ? Math.min(100, Math.max(0, (theaterTime / theaterDuration) * 100)) : 0;

  const togglePause = () => {
    bumpChrome();
    if (!canControl) return;
    if (host.active) {
      host.togglePause();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => {
      if (!theater) setNeedGesture(true);
    });
    else video.pause();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video || host.active) return;
    video.muted = !video.muted;
    setUiMuted(video.muted);
    bumpChrome();
  };

  const setVolume = (value: number) => {
    const video = videoRef.current;
    if (!video || host.active) return;
    const next = Math.min(1, Math.max(0, value));
    video.volume = next;
    if (next > 0) video.muted = false;
    setUiVolume(next);
    setUiMuted(video.muted);
    bumpChrome();
  };

  const seekTo = (time: number) => {
    if (!canControl) return;
    if (host.active) {
      host.seek(time);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = time;
    setUiTime(time);
    bumpChrome();
  };

  const toggleFullscreen = async () => {
    bumpChrome();
    if (window.muvis?.setFullscreen) {
      const now = await window.muvis.isFullscreen?.();
      await window.muvis.setFullscreen(!now);
      return;
    }
    const box = stageBoxRef.current;
    if (!box) return;
    if (!document.fullscreenElement) void box.requestFullscreen?.();
    else void document.exitFullscreen?.();
  };
  toggleFullscreenRef.current = toggleFullscreen;

  return (
    <div className="player" ref={stageBoxRef}>
      <div ref={host.stageRef} className={host.active ? "player__stage player__stage--native" : "player__stage"}>
        {streamPath ? (
          <video ref={videoRef} controls={!theater && canControl && !host.active} playsInline preload="auto" />
        ) : (
          <div className="player__empty">
            <p>{title || "Nada en pantalla"}</p>
            <p className="muted">El host elige una peli de la biblioteca.</p>
          </div>
        )}
        {!theater && needGesture && !host.active ? (
          <button className="player__gesture" type="button" onClick={resume}>
            Tocá para mirar
          </button>
        ) : null}

        {theater ? (
          <div
            className={`player-chrome${chromeVisible ? " is-visible" : " is-hidden"}`}
            onMouseMove={bumpChrome}
            onClick={bumpChrome}
          >
            <div className="player-top">
              <div>
                <button type="button" className="detail__back" style={{ position: "static" }} onClick={chrome?.onBack}>
                  ← Salir
                </button>
                <h2 className="player-title" style={{ marginTop: "0.55rem" }}>
                  {title || ""}
                </h2>
                {chrome?.subtitle ? <p className="player-sub">{chrome.subtitle}</p> : null}
              </div>
              {!chrome?.partyActive && chrome?.onStartParty ? (
                <button
                  type="button"
                  className="party-start"
                  title="Crear sala y abrir chat"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    bumpChrome();
                    chrome.onStartParty?.();
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 3a4 4 0 110 8 4 4 0 010-8zm-7 18v-1a5 5 0 015-5h4a5 5 0 015 5v1" />
                    <path d="M19 8v4M17 10h4" />
                  </svg>
                  <span className="label">Empezar Party</span>
                </button>
              ) : null}
            </div>
            <div className="player-bottom">
              <div className="player-occasional">
                {showSkip ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-chip"
                    onClick={() => {
                      setSkipHidden(true);
                      seekTo(Math.min(theaterDuration || 90, 90));
                      chrome?.onSkipIntro?.();
                    }}
                  >
                    Saltar intro
                  </button>
                ) : null}
                {chrome?.showNextEpisode ? (
                  <button type="button" className="btn btn-ghost btn-chip" onClick={chrome.onNextEpisode}>
                    Siguiente capítulo →
                  </button>
                ) : null}
              </div>
              <div className="scrub">
                <i className="scrub__fill" style={{ width: `${scrubPct}%` }} />
                <input
                  type="range"
                  min={0}
                  max={theaterDuration || 0}
                  step={0.1}
                  value={Math.min(theaterTime, theaterDuration || 0)}
                  disabled={!canControl || !theaterDuration}
                  onChange={(ev) => seekTo(Number(ev.target.value))}
                />
              </div>
              <div className="player-controls">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={theaterPaused ? "Reproducir" : "Pausa"}
                  disabled={!canControl}
                  onClick={togglePause}
                >
                  {theaterPaused ? (
                    <svg viewBox="0 0 24 24">
                      <path d="M8 5l12 7-12 7V5z" fill="currentColor" stroke="none" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24">
                      <path d="M8 5v14M16 5v14" />
                    </svg>
                  )}
                </button>
                <div className="vol-group">
                  <button
                    type="button"
                    className={`icon-btn${uiMuted || uiVolume === 0 ? " is-muted" : ""}`}
                    aria-label={uiMuted || uiVolume === 0 ? "Sonido" : "Silenciar"}
                    disabled={host.active}
                    onClick={toggleMute}
                  >
                    <svg viewBox="0 0 24 24">
                      <path d="M4 10v4h4l5 4V6L8 10H4z" />
                      {uiMuted || uiVolume === 0 ? (
                        <path d="M16 9l5 5M21 9l-5 5" />
                      ) : (
                        <path d="M16 9v6M19 10v4" />
                      )}
                    </svg>
                  </button>
                  <input
                    className="vol-slider"
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={uiMuted ? 0 : uiVolume}
                    disabled={host.active}
                    aria-label="Volumen"
                    onChange={(ev) => setVolume(Number(ev.target.value))}
                  />
                </div>

                <span className="player-time">
                  {formatClock(theaterTime)} / {formatClock(theaterDuration)}
                </span>

                <div className="player-controls__right">
                  {showMenus && tracks?.audio.length ? (
                    <div className="track-menu">
                      <button
                        type="button"
                        className={`icon-btn${audioMenuOpen ? " is-on" : ""}`}
                        aria-label="Audio"
                        aria-expanded={audioMenuOpen}
                        onClick={() => {
                          bumpChrome();
                          setAudioMenuOpen((v) => !v);
                          setSubMenuOpen(false);
                        }}
                      >
                        <svg viewBox="0 0 24 24">
                          <path d="M12 3v10.5a3.5 3.5 0 11-2-3.15V3h2z" />
                          <path d="M6 20h12" />
                        </svg>
                      </button>
                      {audioMenuOpen ? (
                        <div className="track-pop" role="menu">
                          {tracks.audio.map((track) => (
                            <button
                              key={track.index}
                              type="button"
                              role="menuitemradio"
                              className={
                                audioPick.key === mediaKey && audioPick.value === track.index ? "is-active" : ""
                              }
                              onClick={() => {
                                onAudio(track.index);
                                setAudioMenuOpen(false);
                              }}
                            >
                              {track.label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {showMenus && tracks ? (
                    <div className="track-menu">
                      <button
                        type="button"
                        className={`icon-btn${subMenuOpen ? " is-on" : ""}`}
                        aria-label="Subtítulos"
                        aria-expanded={subMenuOpen}
                        onClick={() => {
                          bumpChrome();
                          setSubMenuOpen((v) => !v);
                          setAudioMenuOpen(false);
                        }}
                      >
                        <svg viewBox="0 0 24 24">
                          <rect x="3" y="5" width="18" height="14" rx="2" />
                          <path d="M7 12h6M7 15h10" />
                        </svg>
                      </button>
                      {subMenuOpen ? (
                        <div className="track-pop" role="menu">
                          <button
                            type="button"
                            role="menuitemradio"
                            className={!(subPick.key === mediaKey && subPick.value) ? "is-active" : ""}
                            onClick={() => {
                              onSub("off");
                              setSubMenuOpen(false);
                            }}
                          >
                            Off
                          </button>
                          {tracks.subtitles.map((track) => (
                            <button
                              key={track.name || track.label}
                              type="button"
                              role="menuitemradio"
                              disabled={!track.name}
                              className={
                                subPick.key === mediaKey && subPick.value === track.name ? "is-active" : ""
                              }
                              onClick={() => {
                                if (!track.name) return;
                                onSub(track.name);
                                setSubMenuOpen(false);
                              }}
                            >
                              {track.label}
                              {track.browserSupported ? "" : " (imagen)"}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  <button type="button" className="icon-btn" aria-label="Pantalla completa" onClick={() => void toggleFullscreen()}>
                    <svg viewBox="0 0 24 24">
                      <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {!theater && host.active && canControl ? (
        <div className="player__transport">
          <button type="button" onClick={host.togglePause}>
            {host.ui.paused ? "Play" : "Pausa"}
          </button>
          <input
            type="range"
            min={0}
            max={host.ui.duration || 0}
            step={0.1}
            value={Math.min(host.scrub ?? host.ui.time, host.ui.duration || 0)}
            disabled={!host.ui.duration}
            onChange={(ev) => host.setScrub(Number(ev.target.value))}
            onPointerUp={(ev) => host.seek(Number(ev.currentTarget.value))}
          />
          <span className="muted">
            {formatClock(host.scrub ?? host.ui.time)} / {formatClock(host.ui.duration)}
          </span>
        </div>
      ) : null}
      {!theater && streamPath && itemId && !tracks && !tracksError ? <p className="muted">Cargando pistas…</p> : null}
      {!theater && showMenus && tracks ? (
        <div className="player__tracks">
          {tracks.audio.length ? (
            <label>
              Audio
              <select
                value={audioPick.key === mediaKey && audioPick.value != null ? String(audioPick.value) : ""}
                onChange={(ev) => onAudio(Number(ev.target.value))}
              >
                {tracks.audio.map((track) => (
                  <option key={track.index} value={track.index}>
                    {track.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label>
            Subtítulos
            <select value={subPick.key === mediaKey && subPick.value ? subPick.value : "off"} onChange={(ev) => onSub(ev.target.value)}>
              <option value="off">Off</option>
              {tracks.subtitles.map((track) => (
                <option key={track.name || track.label} value={track.name || ""} disabled={!track.name}>
                  {track.label}
                  {track.browserSupported ? "" : " · no soportado en browser"}
                </option>
              ))}
            </select>
          </label>
          <p className="muted player__why">
            Audio: {sourceLabel(audioSource, tracks.scope)} · Subs: {sourceLabel(subSource, tracks.scope)}
          </p>
          {window.muvis?.mpv ? (
            <label className="check">
              <input
                type="checkbox"
                checked={host.wantNative || imageSub}
                disabled={!host.available || imageSub}
                onChange={(ev) => host.setWantNative(ev.target.checked)}
              />
              Player nativo
            </label>
          ) : null}
          {host.active ? (
            <label className="check">
              <input
                type="checkbox"
                checked={host.passthrough}
                onChange={(ev) => host.setPassthrough(ev.target.checked)}
              />
              Passthrough
            </label>
          ) : null}
        </div>
      ) : null}
      {!theater && directPlay && tracks && tracks.audio.length > 1 && !host.active ? (
        <p className="muted">Direct-play: el browser no cambia el audio. La preferencia queda para el próximo MKV.</p>
      ) : null}
      {!theater && host.active ? (
        <p className="muted">
          {host.embedded
            ? "Player del host. La sala sigue por HLS."
            : "mpv se abrió en su propia ventana. La sala sigue por HLS."}
          {host.passthrough ? " Passthrough puede quedar mudo si el equipo no lo decodifica." : ""}
        </p>
      ) : null}
      {!theater && selectedSub && !selectedSub.browserSupported ? (
        <p className="muted">
          {host.active
            ? "Subtítulo de imagen en el player del host. En el browser se ve el texto, si el archivo lo tiene."
            : "Este subtítulo es imagen (PGS). El browser no lo muestra."}
        </p>
      ) : null}
      {!theater && window.muvis?.mpv && !host.available && (imageSub || host.wantNative) ? (
        <p className="muted">Instalá mpv para el player del host: winget install shinchiro.mpv</p>
      ) : null}
      {host.broken ? <p className="error">{host.broken}</p> : null}
      {saveNote && !theater ? <p className="muted">{saveNote}</p> : null}
      {transcoderWarmup && !playError ? (
        <p className="muted">Preparando reproducción… el transcoder está arrancando.</p>
      ) : null}
      {playError ? <p className="error">{playError}</p> : null}
      {!theater && !canControl && streamPath ? <p className="muted">Seguís al host. Play y pausa se sincronizan solos.</p> : null}
    </div>
  );
}
