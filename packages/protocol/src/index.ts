/** Loopback admin (library + Share). Never included in the public tunnel. */
export const ADMIN_PORT = 8788;
export const ADMIN_ORIGIN = `http://127.0.0.1:${ADMIN_PORT}`;

export type MediaMode = "none" | "local";

export type LocalState = {
  itemId: string;
  episodeId?: string;
  title: string;
  /** Relative URL. Direct-play Range, or an HLS master when the file needs the transcoder. */
  streamPath: string;
  directPlay: boolean;
  playing: boolean;
  time: number;
  updatedAt: number;
  seq: number;
  playAt?: number;
};

export type ChatMessage = {
  id: string;
  name: string;
  text: string;
  at: number;
  kind?: "user" | "system";
};

export type PublicMember = {
  id: string;
  name: string;
  isHost: boolean;
  joinedAt: number;
};

export type RoomSnapshot = {
  pin: string;
  /** Required on /api/media and /api/hls while the room is alive. */
  streamToken: string;
  members: PublicMember[];
  hostId: string | null;
  mediaMode: MediaMode;
  local: LocalState | null;
  chat: ChatMessage[];
  hostOnlyControl: boolean;
  roomPausedForBuffer: boolean;
};

export type ClientToServer =
  | { type: "create"; name?: string; memberId?: string; sessionToken?: string }
  | { type: "join"; pin: string; name?: string; memberId?: string; sessionToken?: string }
  | { type: "leave" }
  | { type: "close_room" }
  | { type: "chat"; text: string }
  | { type: "set_name"; name: string }
  | { type: "set_host_only"; enabled: boolean }
  | { type: "kick"; memberId: string }
  | { type: "transfer_host"; memberId: string }
  | { type: "reaction"; emoji: string }
  | { type: "buffering"; buffering: boolean }
  | { type: "set_local"; itemId: string; episodeId?: string }
  | { type: "local_state"; playing: boolean; time: number }
  | { type: "ping"; t0?: number };

export type ServerToClient =
  | {
      type: "created";
      pin: string;
      memberId: string;
      name: string;
      sessionToken: string;
      snapshot: RoomSnapshot;
    }
  | {
      type: "joined";
      pin: string;
      memberId: string;
      name: string;
      isHost: boolean;
      sessionToken: string;
      snapshot: RoomSnapshot;
    }
  | { type: "error"; message: string }
  | { type: "room"; snapshot: RoomSnapshot }
  | { type: "chat"; message: ChatMessage }
  | {
      type: "local_state";
      playing: boolean;
      time: number;
      updatedAt: number;
      seq: number;
      playAt?: number;
      /** Member id, or "room" when the server pauses/resumes for buffering. */
      from: string;
    }
  | { type: "member_join"; member: PublicMember }
  | { type: "member_leave"; memberId: string }
  | { type: "reaction"; emoji: string; from: string; name: string }
  | { type: "kicked"; reason?: string }
  | { type: "room_closed"; reason?: string }
  | {
      type: "buffering_state";
      buffering: boolean;
      name?: string;
      memberId?: string;
    }
  | { type: "pong"; t0?: number; t1?: number };

/**
 * Audio and subtitles are chosen per browser and stored on the host disk.
 * They are not part of the room snapshot. A future `set_tracks` message
 * (`audioLang`, `subLang | "off"`) could push the host's choice to viewers.
 * v1 does not send it and does not apply it.
 */
export type TrackChoiceSource = "preference" | "global" | "default";

export type AudioTrackInfo = {
  index: number;
  language: string | null;
  title: string | null;
  isDefault: boolean;
  codec: string;
  label: string;
};

export type SubtitleTrackInfo = {
  /** Null for an external sidecar. */
  index: number | null;
  external: boolean;
  /** `0.srt` or `ext-Movie.en.srt`. Null when the browser cannot request it. */
  name: string | null;
  language: string | null;
  title: string | null;
  isDefault: boolean;
  isForced: boolean;
  isHearingImpaired: boolean;
  codec: string;
  browserSupported: boolean;
  label: string;
};

export type MediaTracks = {
  itemId: string;
  episodeId?: string;
  /** seriesId for an episode, movie id otherwise. Prefs are stored under this key. */
  prefKey: string;
  scope: "series" | "movie";
  audio: AudioTrackInfo[];
  subtitles: SubtitleTrackInfo[];
  selected: {
    audioIndex: number | null;
    /** Null means subtitles off. */
    subtitleName: string | null;
    audioSource: TrackChoiceSource;
    subSource: TrackChoiceSource;
  };
};
