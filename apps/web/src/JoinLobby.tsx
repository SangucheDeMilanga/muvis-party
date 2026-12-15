import { ADMIN_ORIGIN } from "@muvis/protocol";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { useRoom } from "./useRoom";

type ShareState = {
  enabled: boolean;
  publicUrl: string | null;
  error: string | null;
  pinDigits: number;
};

type Props = {
  room: ReturnType<typeof useRoom>;
  /** When true, also offer host Share controls (rare: host PC with ?pin=). */
  showShare?: boolean;
};

function useShareBases(publicUrl: string | null) {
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
  return bases;
}

export function JoinLobby({ room, showShare }: Props) {
  const params = new URLSearchParams(window.location.search);
  const [name, setName] = useState(room.name || "");
  const [pin, setPin] = useState(params.get("pin") || "");
  const [canShare, setCanShare] = useState(false);
  const [share, setShare] = useState<ShareState>({
    enabled: false,
    publicUrl: null,
    error: null,
    pinDigits: 4,
  });
  const [busy, setBusy] = useState(false);
  const bases = useShareBases(share.publicUrl);
  const pinOk = pin.length === 4 || pin.length === 6;

  const refreshShare = useCallback(async () => {
    if (!showShare) return;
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
  }, [showShare]);

  useEffect(() => {
    void refreshShare();
  }, [refreshShare]);

  const lanHint = useMemo(
    () => bases.filter((link) => !link.includes("127.0.0.1") && !link.includes("trycloudflare")).join(" · ") || bases[0],
    [bases]
  );

  return (
    <main className="lobby">
      <h1>
        Muvis <span>Party</span>
      </h1>
      <p className="lede">Entrá con el PIN que te pasó el host. La party ya está en marcha.</p>

      {showShare && canShare ? (
        <section className="share-panel">
          <div className="row">
            <strong>Link público</strong>
            <button
              type="button"
              className={share.enabled ? "btn btn-ghost" : "btn btn-play"}
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void fetch(`${ADMIN_ORIGIN}/api/share`, {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ enabled: !share.enabled }),
                })
                  .then((res) => res.json())
                  .then((body: ShareState) => setShare(body))
                  .catch(() => setShare((prev) => ({ ...prev, error: "No se pudo cambiar Share" })))
                  .finally(() => setBusy(false));
              }}
            >
              {share.enabled ? "Cortar Share" : "Abrir Share"}
            </button>
          </div>
          <p className="muted">
            {share.enabled ? share.publicUrl || "Armando el tunnel…" : "Apagado: solo esta PC y la LAN."}
          </p>
          {share.error ? <p className="error">{share.error}</p> : null}
        </section>
      ) : null}

      <label className="field">
        Tu nombre
        <input value={name} maxLength={24} onChange={(ev) => setName(ev.target.value)} placeholder="Cómo te ven en el chat" />
      </label>
      <div className="row">
        <input
          className="pin-input"
          value={pin}
          inputMode="numeric"
          maxLength={6}
          placeholder="PIN"
          onChange={(ev) => setPin(ev.target.value.replace(/\D/g, "").slice(0, 6))}
        />
        <button
          type="button"
          className="btn btn-play"
          disabled={!pinOk || room.status === "connecting"}
          onClick={() => room.join(pin, name)}
        >
          Entrar
        </button>
      </div>
      {room.error ? <p className="error">{room.error}</p> : null}
      {room.status === "connecting" ? <p className="muted">Conectando…</p> : null}
      <p className="muted">Misma red: {lanHint}</p>
    </main>
  );
}
