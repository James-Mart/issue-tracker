import { useEffect, useState } from "react";

/** Chrome drops or stalls long utterances, so text is queued in sentence-sized chunks. */
const MAX_CHUNK_CHARS = 220;

let speakingKey: string | null = null;
let playbackRun = 0;
const listeners = new Set<() => void>();

function setSpeakingKey(key: string | null): void {
  if (speakingKey === key) return;
  speakingKey = key;
  for (const listener of listeners) {
    listener();
  }
}

export function isSpeechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/** Reduces assistant markdown to the prose a listener wants to hear; code blocks are skipped. */
export function markdownToSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, "\n")
    .replace(/~~~[\s\S]*?(~~~|$)/g, "\n")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*([-*+]|\d+[.)])\s+/gm, "")
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, "")
    .replace(/^[ \t]*\|[ \t]*|[ \t]*\|[ \t]*$/gm, "")
    .replace(/[ \t]*\|[ \t]*/g, ", ")
    .replace(/(\*\*|__|~~)/g, "")
    .replace(/(^|\W)[*_](\S[^*_]*?)[*_](?=\W|$)/g, "$1$2")
    .replace(/\\\(|\\\)|\\\[|\\\]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function splitIntoChunks(text: string): string[] {
  const sentences = text.match(/[^.!?\n]+[.!?]*\s*|\n/g) ?? [];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && current.length + sentence.length > MAX_CHUNK_CHARS) {
      chunks.push(current);
      current = "";
    }
    if (sentence.length > MAX_CHUNK_CHARS) {
      for (const word of sentence.split(/\s+/)) {
        if (current && current.length + word.length + 1 > MAX_CHUNK_CHARS) {
          chunks.push(current);
          current = "";
        }
        current = current ? `${current} ${word}` : word;
      }
    } else {
      current += sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks.map((chunk) => chunk.trim()).filter((chunk) => chunk.length > 0);
}

function preferredVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  const lang = (navigator.language || "en").toLowerCase();
  const base = lang.split("-")[0];
  const matching = voices.filter((voice) => voice.lang.toLowerCase().startsWith(base));
  const exact = matching.filter((voice) => voice.lang.toLowerCase() === lang);
  const pool = exact.length > 0 ? exact : matching;
  return (
    pool.find((voice) => /natural|neural|premium|enhanced/i.test(voice.name)) ??
    pool.find((voice) => voice.default) ??
    pool.find((voice) => /google/i.test(voice.name)) ??
    pool[0]
  );
}

export function stopSpeaking(): void {
  if (!isSpeechSupported()) return;
  playbackRun++;
  setSpeakingKey(null);
  window.speechSynthesis.cancel();
}

/** Reads `markdown` aloud, replacing whatever was playing. `key` identifies the message for UI state. */
export function speakMarkdown(key: string, markdown: string): void {
  if (!isSpeechSupported()) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const chunks = splitIntoChunks(markdownToSpeech(markdown));
  if (chunks.length === 0) {
    setSpeakingKey(null);
    return;
  }
  const voice = preferredVoice();
  const run = ++playbackRun;
  setSpeakingKey(key);
  const finish = () => {
    if (playbackRun === run) setSpeakingKey(null);
  };
  chunks.forEach((chunk, index) => {
    const utterance = new SpeechSynthesisUtterance(chunk);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    if (index === chunks.length - 1) utterance.onend = finish;
    utterance.onerror = finish;
    synth.speak(utterance);
  });
}

export function useSpeakingKey(): string | null {
  const [key, setKey] = useState(speakingKey);
  useEffect(() => {
    const listener = () => setKey(speakingKey);
    listeners.add(listener);
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return key;
}
