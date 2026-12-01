import "server-only";
import { createHash } from "node:crypto";
import { get, set } from "./store";

/**
 * Naturlig dansk stemme via Microsoft Azure (neurale stemmer Christel og Jeppe).
 * Slås til ved at sætte AZURE_SPEECH_KEY og AZURE_SPEECH_REGION i Vercel.
 * Hver sætning hentes kun én gang og gemmes derefter i Redis, så forbruget er
 * meget lille (appen siger de samme korte sætninger igen og igen).
 */
export const TTS_VOICES = { christel: "da-DK-ChristelNeural", jeppe: "da-DK-JeppeNeural" } as const;
export type TtsVoice = keyof typeof TTS_VOICES;
export const isTtsVoice = (v: unknown): v is TtsVoice => v === "christel" || v === "jeppe";

export const ttsConfigured = () => Boolean(process.env.AZURE_SPEECH_KEY && process.env.AZURE_SPEECH_REGION);

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** MP3 af teksten. Fra cachen, hvis den er hentet før. */
export async function speech(text: string, voice: TtsVoice): Promise<Uint8Array> {
  const key = `massage:tts:${createHash("sha1").update(`${voice}|${text}`).digest("hex")}`;
  const cached = await get(key).catch(() => null);
  if (cached) return Uint8Array.from(Buffer.from(cached, "base64"));

  const region = process.env.AZURE_SPEECH_REGION!;
  const ssml = `<speak version="1.0" xml:lang="da-DK"><voice name="${TTS_VOICES[voice]}"><prosody rate="-5%">${xml(text)}</prosody></voice></speak>`;
  const res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": process.env.AZURE_SPEECH_KEY!,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
      "User-Agent": "dispos",
    },
    body: ssml,
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Azure-stemme svarede ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  await set(key, Buffer.from(bytes).toString("base64")).catch(() => {});
  return bytes;
}
