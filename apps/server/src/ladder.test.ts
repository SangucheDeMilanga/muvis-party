import assert from "node:assert/strict";
import test from "node:test";
import { filterMasterPlaylist, ladderLimits, qualityAllowed } from "./ladder.ts";

const master = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a-128k",NAME="English",DEFAULT=YES,URI="audio/0/128k/index.m3u8?clientId=x"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a-320k",NAME="English",URI="audio/1/320k/index.m3u8?clientId=x"
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="4k",NAME="Video 1",URI="1/4k/index.m3u8?clientId=x"

#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=16000000,BANDWIDTH=28000000,RESOLUTION=3840x2160,CODECS="avc1.640028,mp4a.40.2",AUDIO="a-320k",CLOSED-CAPTIONS=NONE
0/4k/index.m3u8?clientId=x
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=9600000,BANDWIDTH=12000000,RESOLUTION=2560x1440,CODECS="avc1.640028,mp4a.40.2",AUDIO="a-128k",CLOSED-CAPTIONS=NONE
0/1440p/index.m3u8?clientId=x
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=4800000,BANDWIDTH=8000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="a-128k",CLOSED-CAPTIONS=NONE
0/1080p/index.m3u8?clientId=x
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=2400000,BANDWIDTH=4000000,RESOLUTION=1280x720,CODECS="avc1.640028,mp4a.40.2",AUDIO="a-128k",CLOSED-CAPTIONS=NONE
0/720p/index.m3u8?clientId=x
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=4000000,BANDWIDTH=5000000,RESOLUTION=3840x2160,CODECS="hev1.1.6.L153.B0,mp4a.40.2",AUDIO="a-original",CLOSED-CAPTIONS=NONE
0/original/index.m3u8?clientId=x
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=2000000,BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.640028,mp4a.40.2",AUDIO="a-128k",CLOSED-CAPTIONS=NONE
0/original/index.m3u8?clientId=y
`;

test("hls smoke: master keeps 720p/1080p and drops taller rungs", () => {
  const limits = ladderLimits({ MUVIS_MAX_HEIGHT: "1080", MUVIS_MAX_BITRATE: "8000000" });
  const filtered = filterMasterPlaylist(master, limits);
  assert.match(filtered, /0\/1080p\/index\.m3u8/);
  assert.match(filtered, /0\/720p\/index\.m3u8/);
  assert.match(filtered, /TYPE=AUDIO,GROUP-ID="a-128k"/);
  assert.match(filtered, /TYPE=AUDIO,GROUP-ID="a-320k"/);
  assert.doesNotMatch(filtered, /0\/4k\//);
  assert.doesNotMatch(filtered, /0\/1440p\//);
  assert.doesNotMatch(filtered, /TYPE=VIDEO,GROUP-ID="4k"/);
  assert.doesNotMatch(filtered, /RESOLUTION=3840x2160/);
  assert.match(filtered, /RESOLUTION=1280x720/);
  assert.equal(filtered.split("#EXT-X-STREAM-INF:").length - 1, 3);
});

test("bitrate cap drops 1080p when the ceiling is the 720p rung", () => {
  const limits = ladderLimits({ MUVIS_MAX_HEIGHT: "1080", MUVIS_MAX_BITRATE: "4000000" });
  const filtered = filterMasterPlaylist(master, limits);
  assert.match(filtered, /0\/720p\/index\.m3u8/);
  assert.doesNotMatch(filtered, /0\/1080p\//);
  assert.equal(qualityAllowed("0/720p/index.m3u8", limits), true);
  assert.equal(qualityAllowed("0/1080p/segment-1.mp4", limits), false);
  assert.equal(qualityAllowed("0/4k/index.m3u8", limits), false);
  assert.equal(qualityAllowed("audio/0/320k/index.m3u8", limits), true);
  assert.equal(qualityAllowed("master.m3u8", limits), true);
  assert.equal(qualityAllowed("0/original/index.m3u8", limits), true);
});

test("a zero cap leaves the master untouched", () => {
  const limits = ladderLimits({ MUVIS_MAX_HEIGHT: "0", MUVIS_MAX_BITRATE: "0" });
  assert.equal(filterMasterPlaylist(master, limits), master);
  assert.equal(qualityAllowed("0/8k/index.m3u8", limits), true);
});

test("an absurd height cap still advertises 240p", () => {
  const limits = ladderLimits({ MUVIS_MAX_HEIGHT: "1", MUVIS_MAX_BITRATE: "1" });
  const onlyTall = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=700000,RESOLUTION=426x240,CODECS="avc1.640028,mp4a.40.2",CLOSED-CAPTIONS=NONE
0/240p/index.m3u8?clientId=x
#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",CLOSED-CAPTIONS=NONE
0/1080p/index.m3u8?clientId=x
`;
  const filtered = filterMasterPlaylist(onlyTall, limits);
  assert.match(filtered, /0\/240p\/index\.m3u8/);
  assert.doesNotMatch(filtered, /0\/1080p\//);
  assert.equal(qualityAllowed("0/240p/segment-3.mp4", limits), true);
});

test("defaults match Kyoo 1080p", () => {
  const limits = ladderLimits({});
  assert.equal(limits.maxHeight, 1080);
  assert.equal(limits.maxBitrate, 8_000_000);
});
