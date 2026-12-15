/// <reference types="vite/client" />

interface Window {
  muvis?: {
    pickFolder: () => Promise<string | null>;
    setFullscreen?: (enabled: boolean) => Promise<boolean>;
    isFullscreen?: () => Promise<boolean>;
    mpv?: {
      status: () => Promise<{ available: boolean }>;
      open: (opts: {
        itemId: string;
        episodeId?: string;
        audioIndex: number | null;
        subtitle: string;
        passthrough: boolean;
        playing: boolean;
        time: number;
      }) => Promise<{ ok: boolean; embedded?: boolean; error?: string }>;
      setBounds: (bounds: { x: number; y: number; width: number; height: number; dpr: number }) => Promise<void>;
      command: (cmd: { pause?: boolean; time?: number }) => Promise<void>;
      close: () => Promise<void>;
      onState: (cb: (state: { time: number; paused: boolean; duration: number; error: string | null }) => void) => () => void;
    };
  };
}
