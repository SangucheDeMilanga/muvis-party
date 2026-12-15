import { ADMIN_ORIGIN, type RoomSnapshot } from "@muvis/protocol";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Player } from "./Player";
import { touchContinue } from "./continueWatching";
import { episodeBits, type CatalogItem, type ResolvePlayable } from "./libraryTypes";
import type { useRoom } from "./useRoom";

const REACTIONS = ["❤️", "😂", "😮", "👏", "🔥", "😢"];

type ShareState = {
  enabled: boolean;
  publicUrl: string | null;
  error: string | null;
  pinDigits: number;
};

type Playing = {
  item: CatalogItem;
  episodeId?: string;
  resolved: ResolvePlayable;
};

type Props = {
  playing: Playing;
  room: ReturnType<typeof useRoom>;
  partyOpen: boolean;
  onPartyOpenChange: (open: boolean) => void;
  onBack: () => void;
  onPlayNext: (item: CatalogItem, episodeId: string) => void;
  hostName: string;
};

function useShareBases(pin: string | null, publicUrl: string | null) {
  const [bases, setBases] = useState<string[]>([window.location.origin]);
  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json())
      .then((body: { urls?: string[]; publicUrl?: string | null }) => {
        const port = window.location.port;
        const next = (body.urls || []).map((raw) => {
          const url = new URL(raw);
          if (port && port !== url.port) url.port = port;
          return url.origin;
        });
        if (!next.includes(window.location.origin)) next.unshift(window.location.origin);
        if (body.publicUrl) next.unshift(body.publicUrl);
        if (publicUrl && !next.includes(publicUrl)) next.unshift(publicUrl);
        setBases(next);
      })
      .catch(() => setBases([window.location.origin]));
  }, [publicUrl]);
  return useMemo(
    () => bases.map((origin) => (pin ? `${origin}/?pin=${pin}` : origin)),
    [bases, pin]
  );
}

function useHostShare() {
  const [canShare, setCanShare] = useState(false);
  const [share, setShare] = useState<ShareState>({
    enabled: false,
    publicUrl: null,
    error: null,
    pinDigits: 4,
  });
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${ADMIN_ORIGIN}/api/share`);
      if (res.status === 403) {
        setCanShare(false);
        return;
      }
      if (!res.ok) return;
      setCanShare(true);
      setShare((await res.json()) as ShareState);
    } catch {
      setCanShare(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setEnabled = async (enabled: boolean) => {
    setBusy(true);
    try {
      const res = await fetch(`${ADMIN_ORIGIN}/api/share`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      setCanShare(true);
      setShare((await res.json()) as ShareState);
    } catch {
      setShare((prev) => ({ ...prev, error: "No se pudo cambiar Share" }));
    } finally {
      setBusy(false);
    }
  };

  return { canShare, share, busy, setEnabled };
}

export function PlayerScreen({
  playing,
  room,
  partyOpen,
  onPartyOpenChange,
  onBack,
  onPlayNext,
  hostName,
}: Props) {
  const snap: RoomSnapshot | null = room.snapshot;
  const inRoom = room.status === "in_room" || room.status === "reconnecting";
  const local = snap?.local ?? null;
  const hostShare = useHostShare();
  const links = useShareBases(room.pin, hostShare.share.publicUrl);
  const [chatText, setChatText] = useState("");
  const [partyBusy, setPartyBusy] = useState(false);
  const [toast, setToast] = useState("");

  const item = playing.item;
  const episode =
    item.kind === "series" && playing.episodeId
      ? item.episodes.find((ep) => ep.id === playing.episodeId) ?? null
      : null;

  const nextEpisode = useMemo(() => {
    if (item.kind !== "series" || !episode) return null;
    const ordered = [...item.episodes].sort((a, b) => a.season - b.season || a.episode - b.episode);
    const idx = ordered.findIndex((ep) => ep.id === episode.id);
    return idx >= 0 ? ordered[idx + 1] ?? null : null;
  }, [episode, item]);

  const subtitle = episode
    ? (() => {
        const bits = episodeBits(episode, item.title);
        return `${bits.code}${bits.name ? ` · ${bits.name}` : ""}`;
      })()
    : item.year
      ? `${item.year} · Película`
      : "Película";

  const streamPath = local?.streamPath || playing.resolved.streamPath;
  const streamToken = snap?.streamToken || null;
  const directPlay = local ? Boolean(local.directPlay) : playing.resolved.directPlay;
  const title = local?.title || playing.resolved.title || item.title;
  const canControl = !inRoom || room.isHost || snap?.hostOnlyControl === false;
  const copyLink =
    hostShare.share.publicUrl && room.pin
      ? `${hostShare.share.publicUrl}/?pin=${room.pin}`
      : links.find((link) => !link.includes("127.0.0.1")) || links[0] || "";

  useEffect(() => {
    touchContinue({
      itemId: item.id,
      episodeId: playing.episodeId,
      title: item.title,
      kind: item.kind,
    });
  }, [item.id, item.kind, item.title, playing.episodeId]);

  const startParty = () => {
    if (partyBusy) return;
    setPartyBusy(true);
    if (!inRoom) {
      room.create(hostName || "Host");
      onPartyOpenChange(true);
      setToast("Creando party…");
    } else {
      onPartyOpenChange(true);
      setToast(`Party activa · PIN ${room.pin}`);
    }
    window.setTimeout(() => setPartyBusy(false), 1200);
  };

  useEffect(() => {
    if (!inRoom || !room.isHost) return;
    if (
      local?.itemId === playing.resolved.itemId &&
      (local.episodeId || "") === (playing.resolved.episodeId || "")
    ) {
      return;
    }
    room.send({
      type: "set_local",
      itemId: playing.resolved.itemId,
      episodeId: playing.resolved.episodeId,
    });
  }, [
    inRoom,
    local?.episodeId,
    local?.itemId,
    playing.resolved.episodeId,
    playing.resolved.itemId,
    room.isHost,
    room.send,
  ]);

  useEffect(() => {
    if (inRoom && partyOpen && room.pin) {
      setToast(`Party creada · PIN ${room.pin}`);
      const t = window.setTimeout(() => setToast(""), 2800);
      return () => window.clearTimeout(t);
    }
  }, [inRoom, partyOpen, room.pin]);

  const sendChat = () => {
    const text = chatText.trim();
    if (!text) return;
    room.send({ type: "chat", text });
    setChatText("");
  };

  const showParty = partyOpen && inRoom;

  return (
    <section className="screen is-active player-screen" data-screen="player">
      <div className={`player-shell${showParty ? " is-party" : ""}`}>
        <div className="player-main">
          <div className="player-stage">
            <Player
              theater
              title={title}
              itemId={playing.resolved.itemId}
              episodeId={playing.resolved.episodeId}
              streamPath={streamPath}
              streamToken={streamToken}
              directPlay={directPlay}
              canControl={canControl}
              memberId={room.memberId}
              roomPaused={Boolean(snap?.roomPausedForBuffer)}
              playback={inRoom ? room.playback : null}
              clockOffsetMs={room.clockOffsetMs}
              onHostState={(playingState, time) => {
                if (inRoom) room.send({ type: "local_state", playing: playingState, time });
              }}
              onBuffering={(buffering) => {
                if (inRoom) room.send({ type: "buffering", buffering });
              }}
              chrome={{
                subtitle,
                partyActive: showParty,
                onBack,
                onStartParty: () => void startParty(),
                showNextEpisode: Boolean(nextEpisode),
                onNextEpisode: () => {
                  if (nextEpisode) onPlayNext(item, nextEpisode.id);
                },
                showSkipIntro: Boolean(episode),
              }}
            />
            {snap?.roomPausedForBuffer ? <p className="banner">Alguien está bufferando. Pausamos a todos.</p> : null}
            {toast ? <div className={`party-toast${toast ? " is-on" : ""}`}>{toast}</div> : null}
            {room.error ? <p className="error" style={{ position: "absolute", left: 12, bottom: 12 }}>{room.error}</p> : null}
          </div>
        </div>

        <aside className="party-side" aria-label="Chat de la party">
          <div className="party-side__head">
            <div>
              <strong>Party</strong>
              <div className="party-side__pin">{room.pin || "····"}</div>
            </div>
            <button
              type="button"
              className="icon-btn"
              aria-label="Cerrar chat"
              onClick={() => onPartyOpenChange(false)}
            >
              <svg viewBox="0 0 24 24">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          <div className="party-side__actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void navigator.clipboard?.writeText(copyLink)}
            >
              Copiar link
            </button>
            {room.isHost && hostShare.canShare ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={hostShare.busy}
                onClick={() => void hostShare.setEnabled(!hostShare.share.enabled)}
              >
                {hostShare.share.enabled ? "Cortar Share" : "Share"}
              </button>
            ) : null}
            {room.isHost ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => room.send({ type: "close_room" })}>
                Cerrar sala
              </button>
            ) : null}
            <button type="button" className="btn btn-ghost btn-sm" onClick={room.leave}>
              Salir
            </button>
          </div>

          <div className="party-members">
            {(snap?.members ?? []).map((member) => (
              <span key={member.id} className={`chip${member.isHost ? " is-host" : ""}`}>
                {member.name}
                {member.isHost ? " · host" : ""}
                {room.isHost && member.id !== room.memberId ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      style={{ padding: "0 0.25rem", minHeight: 0 }}
                      onClick={() => room.send({ type: "kick", memberId: member.id })}
                    >
                      ✕
                    </button>
                  </>
                ) : null}
              </span>
            ))}
          </div>

          <div className="reactions-bar">
            {REACTIONS.map((emoji) => (
              <button key={emoji} type="button" onClick={() => room.send({ type: "reaction", emoji })}>
                {emoji}
              </button>
            ))}
            {room.reactions.map((item) => (
              <span key={item.id} className="muted">
                {item.emoji} {item.name}
              </span>
            ))}
          </div>

          <div className="chat-log">
            {(snap?.chat ?? []).map((message) => (
              <div key={message.id} className={`chat-line${message.kind === "system" ? " is-system" : ""}`}>
                {message.kind === "system" ? (
                  message.text
                ) : (
                  <>
                    <strong>{message.name}</strong>: {message.text}
                  </>
                )}
              </div>
            ))}
          </div>
          <form
            className="chat-form"
            onSubmit={(ev) => {
              ev.preventDefault();
              sendChat();
            }}
          >
            <input
              value={chatText}
              maxLength={200}
              placeholder="Mensaje…"
              autoComplete="off"
              onChange={(ev) => setChatText(ev.target.value)}
            />
            <button type="submit">Enviar</button>
          </form>
          {hostShare.share.error ? <p className="error" style={{ padding: "0 0.9rem" }}>{hostShare.share.error}</p> : null}
        </aside>
      </div>
    </section>
  );
}
