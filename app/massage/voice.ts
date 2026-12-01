"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBeeper } from "../traening/device";

export interface VoiceOption {
  id: string;
  label: string;
  hint: string;
}

export interface Voice {
  /** Lyd og stemme er slået til på denne telefon */
  sound: boolean;
  /** Slå til. Skal ske fra et tryk (iPhone kræver det). `hello` siger en kort bekræftelse. */
  enable: (hello?: boolean) => void;
  disable: () => void;
  beep: (freq: number, ms: number, volume?: number) => void;
  speak: (text: string) => void;
  /** Stemmer at vælge mellem på denne telefon */
  options: VoiceOption[];
  choice: string;
  choose: (id: string) => void;
  /** Afspil en prøve med en bestemt stemme (fra et tryk) */
  test: (id: string, text: string) => void;
}

const STORAGE = "ms-voice";
/** Tom lydfil — afspilles i selve trykket for at låse lyd op på iPhone. */
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
const NATURAL: VoiceOption[] = [
  { id: "christel", label: "Christel", hint: "Naturlig kvindestemme" },
  { id: "jeppe", label: "Jeppe", hint: "Naturlig mandestemme" },
];

/** Bedste danske stemme på telefonen: premium > forbedret > standard. */
function quality(v: SpeechSynthesisVoice): number {
  const s = `${v.name} ${v.voiceURI}`.toLowerCase();
  if (s.includes("premium")) return 3;
  if (s.includes("enhanced") || s.includes("forbedret") || s.includes("neural") || s.includes("natural")) return 2;
  return v.localService ? 1 : 0.5;
}

const qualityHint = (q: number) => (q >= 3 ? "Premium på telefonen" : q >= 2 ? "Forbedret på telefonen" : "Telefonens standardstemme");

/**
 * Korte talte kommandoer på dansk, så man ikke behøver kigge på skærmen.
 * Naturlige stemmer (Christel/Jeppe via Azure) bruges, når de er sat op —
 * ellers den bedste danske stemme, telefonen har. Kun den telefon, der har
 * slået lyd til, taler, så I ikke hører det dobbelt.
 */
export function useVoice(tts: boolean): Voice {
  const { init, beep: rawBeep } = useBeeper();
  const [sound, setSound] = useState(false);
  const on = useRef(false);
  const [deviceVoices, setDeviceVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [choice, setChoice] = useState<string>("auto");
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE);
      if (saved) setChoice(saved);
    } catch {
      /* fint */
    }
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth) return;
    const pick = () => setDeviceVoices(synth.getVoices().filter((v) => v.lang?.toLowerCase().startsWith("da")).sort((a, b) => quality(b) - quality(a)));
    pick();
    synth.addEventListener?.("voiceschanged", pick);
    return () => synth.removeEventListener?.("voiceschanged", pick);
  }, []);

  const options = useMemo<VoiceOption[]>(
    () => {
      // Safari kan vise den samme stemme flere gange under samme navn — nummerér dem, så de kan skelnes.
      const seen = new Map<string, number>();
      const device = deviceVoices.map((v) => {
        const n = (seen.get(v.name) ?? 0) + 1;
        seen.set(v.name, n);
        const dupes = deviceVoices.filter((x) => x.name === v.name).length;
        return { id: `device:${v.voiceURI}`, label: dupes > 1 ? `${v.name} (${n})` : v.name, hint: qualityHint(quality(v)) };
      });
      return [...(tts ? NATURAL : []), ...device];
    },
    [tts, deviceVoices],
  );

  // "auto": naturlig stemme hvis muligt, ellers telefonens bedste.
  const effective = useMemo(() => {
    if (options.some((o) => o.id === choice)) return choice;
    return options[0]?.id ?? "none";
  }, [choice, options]);

  const sayDevice = useCallback(
    (text: string, id: string) => {
      const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
      if (!synth || typeof SpeechSynthesisUtterance === "undefined") return;
      try {
        synth.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "da-DK";
        const v = deviceVoices.find((x) => `device:${x.voiceURI}` === id) ?? deviceVoices[0];
        if (v) u.voice = v;
        u.rate = 0.95;
        synth.speak(u);
      } catch {
        /* ingen stemme — bip må gøre det */
      }
    },
    [deviceVoices],
  );

  const say = useCallback(
    (text: string, id: string) => {
      if (id === "christel" || id === "jeppe") {
        const a = audio.current ?? (audio.current = new Audio());
        a.src = `/api/massage/tal?v=${id}&t=${encodeURIComponent(text)}`;
        a.play().catch(() => sayDevice(text, "")); // fejler den naturlige stemme, tager telefonen over
        return;
      }
      sayDevice(text, id);
    },
    [sayDevice],
  );

  const unlock = useCallback(() => {
    init();
    try {
      const a = audio.current ?? (audio.current = new Audio());
      a.src = SILENT;
      a.play().catch(() => {});
    } catch {
      /* fint */
    }
  }, [init]);

  const enable = useCallback(
    (hello = false) => {
      unlock();
      on.current = true;
      setSound(true);
      if (hello) say("Stemme slået til.", effective);
      else sayDevice(" ", ""); // låser telefonens stemme op i selve trykket
    },
    [unlock, say, sayDevice, effective],
  );

  const disable = useCallback(() => {
    on.current = false;
    setSound(false);
    try {
      window.speechSynthesis?.cancel();
      audio.current?.pause();
    } catch {
      /* fint */
    }
  }, []);

  const choose = useCallback((id: string) => {
    setChoice(id);
    try {
      localStorage.setItem(STORAGE, id);
    } catch {
      /* fint */
    }
  }, []);

  const test = useCallback(
    (id: string, text: string) => {
      unlock();
      say(text, id);
    },
    [unlock, say],
  );

  const beep = useCallback((f: number, ms: number, v?: number) => void (on.current && rawBeep(f, ms, v)), [rawBeep]);
  const speak = useCallback((t: string) => void (on.current && say(t, effective)), [say, effective]);

  return useMemo(
    () => ({ sound, enable, disable, beep, speak, options, choice: effective, choose, test }),
    [sound, enable, disable, beep, speak, options, effective, choose, test],
  );
}
