"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBeeper } from "../traening/device";

export interface Voice {
  /** Lyd og stemme er slået til på denne telefon */
  sound: boolean;
  /** Slå til. Skal ske fra et tryk (iPhone kræver det). `hello` siger en kort bekræftelse. */
  enable: (hello?: boolean) => void;
  disable: () => void;
  beep: (freq: number, ms: number, volume?: number) => void;
  speak: (text: string) => void;
}

/**
 * Korte talte kommandoer på dansk via telefonens indbyggede stemme
 * (Web Speech API), så man ikke behøver kigge på skærmen.
 * Kun den telefon, der har slået lyd til, taler — så I ikke hører det dobbelt.
 */
export function useVoice(): Voice {
  const { init, beep: rawBeep } = useBeeper();
  const [sound, setSound] = useState(false);
  const on = useRef(false);
  const danish = useRef<SpeechSynthesisVoice | null>(null);

  useEffect(() => {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth) return;
    const pick = () => {
      const voices = synth.getVoices();
      danish.current = voices.find((v) => v.lang?.toLowerCase().startsWith("da")) ?? null;
    };
    pick();
    synth.addEventListener?.("voiceschanged", pick);
    return () => synth.removeEventListener?.("voiceschanged", pick);
  }, []);

  const say = useCallback((text: string) => {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth || typeof SpeechSynthesisUtterance === "undefined") return;
    try {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "da-DK";
      if (danish.current) u.voice = danish.current;
      u.rate = 0.95;
      synth.speak(u);
    } catch {
      /* ingen stemme — bip må gøre det */
    }
  }, []);

  const enable = useCallback(
    (hello = false) => {
      init();
      on.current = true;
      setSound(true);
      // Første udtale skal ske i selve trykket for at låse stemmen op på iPhone.
      say(hello ? "Stemme slået til." : " ");
    },
    [init, say],
  );

  const disable = useCallback(() => {
    on.current = false;
    setSound(false);
    try {
      window.speechSynthesis?.cancel();
    } catch {
      /* fint */
    }
  }, []);

  const beep = useCallback((f: number, ms: number, v?: number) => on.current && rawBeep(f, ms, v), [rawBeep]);
  const speak = useCallback((t: string) => on.current && say(t), [say]);

  return useMemo(() => ({ sound, enable, disable, beep, speak }), [sound, enable, disable, beep, speak]);
}
