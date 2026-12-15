import { ADMIN_ORIGIN } from "@muvis/protocol";
import { useState } from "react";
import type { CatalogItem } from "./libraryTypes";

type Props = {
  item: CatalogItem;
  onClick: () => void;
};

export function Poster({ item, onClick }: Props) {
  const [broken, setBroken] = useState(false);
  const showImg = Boolean(item.hasPoster && !broken);

  return (
    <button type="button" className="poster" aria-label={item.title} onClick={onClick}>
      {showImg ? (
        <img
          className="poster__art poster__img"
          alt=""
          loading="lazy"
          src={`${ADMIN_ORIGIN}/api/library/poster/${encodeURIComponent(item.id)}`}
          onError={() => setBroken(true)}
        />
      ) : (
        <span className="poster__fallback" style={{ ["--art" as string]: "linear-gradient(155deg,#2a2150,#111)" }}>
          <strong>{item.title}</strong>
        </span>
      )}
    </button>
  );
}

export function posterUrl(id: string): string {
  return `${ADMIN_ORIGIN}/api/library/poster/${encodeURIComponent(id)}`;
}
