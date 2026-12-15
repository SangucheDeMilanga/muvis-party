import assert from "node:assert/strict";
import test from "node:test";
import { detectTextLanguage, normalizeLang, resolveLanguage, trackLabel } from "./lang.ts";

test("normalizes container tags to short codes", () => {
  assert.equal(normalizeLang("eng"), "en");
  assert.equal(normalizeLang("spa"), "es");
  assert.equal(normalizeLang("es-419"), "es");
  assert.equal(normalizeLang("en_US"), "en");
  assert.equal(normalizeLang("jpn"), "ja");
  assert.equal(normalizeLang("und"), null);
  assert.equal(normalizeLang(""), null);
  assert.equal(normalizeLang(null), null);
});

test("title English with und language resolves from the keyword", () => {
  const hit = resolveLanguage({ tag: "und", title: "English", filename: "Show.S01E02.mkv", flagText: "English" });
  assert.equal(hit.language, "en");
  assert.equal(hit.from, "keyword");
});

test("filename keywords resolve one language and ignore a bilingual name", () => {
  assert.equal(resolveLanguage({ tag: "", filename: "Movie.LATINO.mkv", flagText: "" }).language, "es");
  assert.equal(resolveLanguage({ tag: "", filename: "Movie.castellano.mkv", flagText: "" }).language, "es");
  assert.equal(resolveLanguage({ tag: "und", filename: "Movie.ENG.SPA.mkv", flagText: "" }).language, null);
  assert.equal(resolveLanguage({ tag: "", filename: "It.2017.mkv", flagText: "" }).language, null);
});

test("container tag wins over a conflicting title", () => {
  const hit = resolveLanguage({ tag: "spa", title: "English", flagText: "English" });
  assert.equal(hit.language, "es");
  assert.equal(hit.from, "tag");
});

test("forced and sdh come from the track title, not the video filename", () => {
  const titled = resolveLanguage({
    tag: "es",
    title: "Español Forced",
    filename: "Show.S01E01.mkv",
    flagText: "Español Forced",
  });
  assert.equal(titled.forced, true);
  assert.equal(titled.hearingImpaired, false);
  const clean = resolveLanguage({
    tag: "en",
    title: "Commentary",
    filename: "Movie.forced.sdh.mkv",
    flagText: "Commentary",
  });
  assert.equal(clean.forced, false);
  assert.equal(clean.hearingImpaired, false);
  const sdh = resolveLanguage({ tag: "en", title: "English SDH", flagText: "English SDH" });
  assert.equal(sdh.language, "en");
  assert.equal(sdh.hearingImpaired, true);
});

test("hi is hearing-impaired unless the word is hindi", () => {
  assert.equal(resolveLanguage({ title: "hi", flagText: "hi" }).language, null);
  assert.equal(resolveLanguage({ title: "hi", flagText: "hi" }).hearingImpaired, true);
  assert.equal(resolveLanguage({ title: "Hindi", flagText: "Hindi" }).language, "hi");
});

test("text detection distinguishes a subtitle sample", () => {
  assert.equal(
    detectTextLanguage("this is what you know and they were not there with the other people about what would happen"),
    "en"
  );
  assert.equal(
    detectTextLanguage("esto es lo que estaba haciendo porque ahora no tiene nada que ver y gracias por todo esto que estaba aqui"),
    "es"
  );
  assert.equal(detectTextLanguage("これは日本語のテストです"), "ja");
  assert.equal(detectTextLanguage("hola"), null);
});

test("labels use the language and keep a useful title", () => {
  assert.equal(trackLabel("en", "Commentary", {}, "Audio 1"), "Inglés (Commentary)");
  assert.equal(trackLabel("en", "English", {}, "Audio 1"), "Inglés");
  assert.equal(trackLabel("es", null, { forced: true }, "Sub 1"), "Español (Forced)");
  assert.equal(trackLabel(null, null, {}, "Audio 2"), "Audio 2");
});
