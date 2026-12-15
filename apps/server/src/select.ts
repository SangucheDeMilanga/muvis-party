import type { AudioTrackInfo, SubtitleTrackInfo, TrackChoiceSource } from "@muvis/protocol";

export type TrackPref = {
  audioLang: string | null;
  subLang: string | "off" | null;
  preferForced?: boolean;
  updatedAt?: number;
};

export type TrackChoice = {
  audioIndex: number | null;
  subtitleName: string | null;
  audioSource: TrackChoiceSource;
  subSource: TrackChoiceSource;
};

function matchAudio(tracks: AudioTrackInfo[], lang: string): AudioTrackInfo | null {
  const hits = tracks.filter((track) => track.language === lang);
  if (!hits.length) return null;
  return hits.find((track) => track.isDefault) || hits[0];
}

function matchSub(subs: SubtitleTrackInfo[], lang: string, preferForced: boolean): SubtitleTrackInfo | null {
  let hits = subs.filter((track) => track.language === lang && track.name);
  if (!hits.length) return null;
  if (preferForced) {
    const forced = hits.filter((track) => track.isForced);
    if (forced.length) hits = forced;
  } else {
    const plain = hits.filter((track) => !track.isForced);
    if (plain.length) hits = plain;
  }
  const readable = hits.filter((track) => track.browserSupported);
  const pool = readable.length ? readable : hits;
  const spoken = pool.filter((track) => !track.isHearingImpaired);
  const narrowed = spoken.length ? spoken : pool;
  return narrowed.find((track) => track.isDefault) || narrowed[0];
}

function pickAudio(audio: AudioTrackInfo[], prefs: { title: TrackPref | null; global: TrackPref | null }): Pick<TrackChoice, "audioIndex" | "audioSource"> {
  if (prefs.title?.audioLang) {
    const hit = matchAudio(audio, prefs.title.audioLang);
    if (hit) return { audioIndex: hit.index, audioSource: "preference" };
  }
  if (prefs.global?.audioLang) {
    const hit = matchAudio(audio, prefs.global.audioLang);
    if (hit) return { audioIndex: hit.index, audioSource: "global" };
  }
  const fallback = audio.find((track) => track.isDefault) || audio[0] || null;
  return { audioIndex: fallback ? fallback.index : null, audioSource: "default" };
}

function pickSub(subs: SubtitleTrackInfo[], prefs: { title: TrackPref | null; global: TrackPref | null }): Pick<TrackChoice, "subtitleName" | "subSource"> {
  const title = prefs.title;
  if (title?.subLang === "off") return { subtitleName: null, subSource: "preference" };
  if (title?.subLang) {
    const hit = matchSub(subs, title.subLang, Boolean(title.preferForced));
    if (hit?.name) return { subtitleName: hit.name, subSource: "preference" };
  }
  const global = prefs.global;
  if (global?.subLang === "off") return { subtitleName: null, subSource: "global" };
  if (global?.subLang) {
    const hit = matchSub(subs, global.subLang, Boolean(global.preferForced));
    if (hit?.name) return { subtitleName: hit.name, subSource: "global" };
  }
  const fallback = subs.find((track) => track.isDefault && track.name) || null;
  return { subtitleName: fallback?.name ?? null, subSource: "default" };
}

/** Series/movie pref, then global, then the container default. Languages, never indexes. */
export function chooseTracks(
  audio: AudioTrackInfo[],
  subs: SubtitleTrackInfo[],
  prefs: { title: TrackPref | null; global: TrackPref | null }
): TrackChoice {
  return { ...pickAudio(audio, prefs), ...pickSub(subs, prefs) };
}
