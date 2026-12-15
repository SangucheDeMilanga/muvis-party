import { useCallback, useEffect, useMemo, useState } from "react";
import { Detail } from "./Detail";
import { Drawer } from "./Drawer";
import { Home } from "./Home";
import { JoinLobby } from "./JoinLobby";
import { PlayerScreen } from "./PlayerScreen";
import { SearchOverlay } from "./SearchOverlay";
import { markOpened } from "./continueWatching";
import type { CatalogItem, ResolvePlayable } from "./libraryTypes";
import { useLibrary } from "./useLibrary";
import { useRoom } from "./useRoom";

type Screen = "home" | "detail" | "player";

type Playing = {
  item: CatalogItem;
  episodeId?: string;
  resolved: ResolvePlayable;
};

function initialPin(): string {
  return new URLSearchParams(window.location.search).get("pin") || "";
}

export function App() {
  const room = useRoom();
  const library = useLibrary();
  const pinParam = useMemo(() => initialPin(), []);

  const [screen, setScreen] = useState<Screen>("home");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [partyOpen, setPartyOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hostName, setHostName] = useState(() => {
    try {
      return localStorage.getItem("muvis-host-name") || "Host";
    } catch {
      return "Host";
    }
  });
  const [playError, setPlayError] = useState<string | null>(null);

  const isViewerEntry =
    Boolean(pinParam) || library.hostOk === false || (room.status === "in_room" && !room.isHost);

  // Viewer already in room (joined) → player/party view
  const viewerInRoom = room.status === "in_room" || room.status === "reconnecting";

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setSearchOpen(false);
        setDrawerOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("muvis-host-name", hostName);
    } catch {
      /* ignore */
    }
  }, [hostName]);

  const openDetail = useCallback(
    (id: string) => {
      markOpened(id);
      library.refreshLocal();
      setDetailId(id);
      setScreen("detail");
      setSearchOpen(false);
    },
    [library]
  );

  const startPlay = useCallback(
    async (item: CatalogItem, episodeId?: string) => {
      setPlayError(null);
      try {
        const resolved = await library.resolve(item.id, episodeId);
        markOpened(item.id);
        library.refreshLocal();
        setPlaying({ item, episodeId: resolved.episodeId || episodeId, resolved });
        setScreen("player");
        setPartyOpen(false);
      } catch (err) {
        setPlayError(err instanceof Error ? err.message : "No se pudo reproducir");
      }
    },
    [library]
  );

  const detailItem = detailId ? library.byId.get(detailId) ?? null : null;

  // Viewer path: join lobby or in-room player
  if (isViewerEntry && library.hostOk !== true) {
    if (viewerInRoom && room.snapshot?.local) {
      const local = room.snapshot.local;
      const fakeItem: CatalogItem = {
        kind: local.episodeId ? "series" : "movie",
        id: local.itemId,
        title: local.title,
        episodes: local.episodeId
          ? [{ id: local.episodeId, season: 0, episode: 0, title: local.title }]
          : [],
      } as CatalogItem;
      return (
        <div className="app">
          <PlayerScreen
            playing={{
              item: fakeItem,
              episodeId: local.episodeId,
              resolved: {
                itemId: local.itemId,
                episodeId: local.episodeId,
                title: local.title,
                streamPath: local.streamPath,
                directPlay: local.directPlay,
              },
            }}
            room={room}
            partyOpen
            onPartyOpenChange={() => undefined}
            onBack={room.leave}
            onPlayNext={() => undefined}
            hostName={room.name || "Viewer"}
          />
        </div>
      );
    }
    if (viewerInRoom && !room.snapshot?.local) {
      return (
        <div className="app">
          <main className="lobby">
            <h1>
              Muvis <span>Party</span>
            </h1>
            <p className="lede">Estás en la sala. Esperando que el host elija qué mirar…</p>
            <p className="muted">PIN {room.pin}</p>
            <button type="button" className="btn btn-ghost" onClick={room.leave}>
              Salir
            </button>
          </main>
        </div>
      );
    }
    return (
      <div className="app">
        <JoinLobby room={room} />
      </div>
    );
  }

  // Host PC: streaming shell
  if (screen === "player" && playing) {
    return (
      <div className="app">
        <PlayerScreen
          playing={playing}
          room={room}
          partyOpen={partyOpen}
          onPartyOpenChange={setPartyOpen}
          onBack={() => {
            if (detailId) setScreen("detail");
            else setScreen("home");
            setPartyOpen(false);
          }}
          onPlayNext={(item, episodeId) => void startPlay(item, episodeId)}
          hostName={hostName}
        />
        {playError ? <p className="hint-bar">{playError}</p> : null}
      </div>
    );
  }

  return (
    <div className="app">
      {screen === "detail" && detailItem ? (
        <Detail
          item={detailItem}
          onBack={() => setScreen("home")}
          onSearch={() => setSearchOpen(true)}
          onPlay={(item, episodeId) => void startPlay(item, episodeId)}
        />
      ) : (
        <Home
          library={library}
          onOpenDetail={openDetail}
          onPlay={(item, episodeId) => void startPlay(item, episodeId)}
          onMenu={() => setDrawerOpen(true)}
          onSearch={() => setSearchOpen(true)}
        />
      )}

      <SearchOverlay
        open={searchOpen}
        catalog={library.catalog}
        onClose={() => setSearchOpen(false)}
        onPick={openDetail}
      />
      <Drawer
        open={drawerOpen}
        library={library}
        hostName={hostName}
        onHostName={setHostName}
        onClose={() => setDrawerOpen(false)}
        onHome={() => setScreen("home")}
        onSearch={() => setSearchOpen(true)}
      />
      {playError ? <p className="hint-bar">{playError}</p> : null}
    </div>
  );
}
