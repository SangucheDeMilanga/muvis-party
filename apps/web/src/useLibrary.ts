import { ADMIN_ORIGIN } from "@muvis/protocol";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getContinueWatching, getRecentIds } from "./continueWatching";
import {
  asCatalog,
  type CatalogItem,
  type CatalogSeries,
  type PublicLibrary,
  type ResolvePlayable,
} from "./libraryTypes";

export function useLibrary() {
  const [library, setLibrary] = useState<PublicLibrary | null>(null);
  const [hostOk, setHostOk] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${ADMIN_ORIGIN}/api/library`);
      if (res.status === 403) {
        setHostOk(false);
        setLibrary(null);
        return;
      }
      if (!res.ok) throw new Error("No se pudo leer la biblioteca");
      setHostOk(true);
      setLibrary((await res.json()) as PublicLibrary);
      setError(null);
    } catch {
      setHostOk(false);
      setLibrary(null);
      setError("La biblioteca solo se abre en la PC del host.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const catalog = useMemo(() => asCatalog(library), [library]);
  const byId = useMemo(() => {
    const map = new Map<string, CatalogItem>();
    for (const item of catalog) map.set(item.id, item);
    return map;
  }, [catalog]);

  const refreshLocal = () => setTick((n) => n + 1);

  const heroItems = useMemo(() => {
    void tick;
    const recent = getRecentIds()
      .map((id) => byId.get(id))
      .filter((item): item is CatalogItem => Boolean(item));
    // Fallback "más recientes": last entries in the index (scan append order) then rest.
    const newestFirst = [...catalog].reverse();
    const rest = newestFirst.filter((item) => !recent.some((hit) => hit.id === item.id));
    return [...recent, ...rest].slice(0, 3);
  }, [byId, catalog, tick]);

  const continueItems = useMemo(() => {
    void tick;
    return getContinueWatching()
      .map((entry) => {
        const item = byId.get(entry.itemId);
        if (!item) return null;
        return { item, entry };
      })
      .filter((row): row is { item: CatalogItem; entry: NonNullable<ReturnType<typeof getContinueWatching>[number]> } =>
        Boolean(row)
      )
      .slice(0, 12);
  }, [byId, tick]);

  const picks = useMemo(() => {
    const withArt = catalog.filter((item) => item.hasPoster || item.backdropUrl || item.overview);
    const source = withArt.length ? withArt : catalog;
    return source.slice(0, 12);
  }, [catalog]);

  const series = useMemo(() => catalog.filter((item): item is CatalogSeries => item.kind === "series"), [catalog]);
  const movies = useMemo(() => catalog.filter((item) => item.kind === "movie"), [catalog]);

  const addRoot = async (folder: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${ADMIN_ORIGIN}/api/library/roots`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: folder }),
      });
      const body = (await res.json()) as { error?: string; library?: PublicLibrary };
      if (!res.ok) throw new Error(body.error || "No se pudo agregar");
      if (body.library) setLibrary(body.library);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error");
    } finally {
      setBusy(false);
    }
  };

  const rescan = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${ADMIN_ORIGIN}/api/library/rescan`, { method: "POST" });
      const body = (await res.json()) as { library?: PublicLibrary; error?: string };
      if (!res.ok) throw new Error(body.error || "No se pudo re-escanear");
      if (body.library) setLibrary(body.library);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo re-escanear");
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (itemId: string, episodeId?: string): Promise<ResolvePlayable> => {
    const query = episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : "";
    const res = await fetch(`${ADMIN_ORIGIN}/api/library/resolve/${encodeURIComponent(itemId)}${query}`);
    const body = (await res.json()) as ResolvePlayable & { error?: string };
    if (!res.ok) throw new Error(body.error || "No se pudo abrir el archivo");
    return body;
  };

  return {
    library,
    hostOk,
    error,
    busy,
    catalog,
    byId,
    heroItems,
    continueItems,
    picks,
    series,
    movies,
    load,
    addRoot,
    rescan,
    resolve,
    refreshLocal,
  };
}

export type LibraryApi = ReturnType<typeof useLibrary>;
