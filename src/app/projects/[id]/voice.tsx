"use client";

/** Dictation into the message box, where the browser can do it. */
import { Mic, Square } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { useT } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";

type Recognition = {
  continuous: boolean;
  lang: string;
  onresult: (event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
};

const recognizer = () => {
  const scope = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
};

export function VoiceButton({ onText, onError }: { onText: (text: string) => void; onError: (message: string) => void }) {
  const tr = useT();
  const supported = useSyncExternalStore(() => () => {}, () => Boolean(recognizer()), () => false);
  const [listening, setListening] = useState(false);
  const current = useRef<Recognition>(null);
  // The latest one, which appends to what is in the box now.
  const write = useRef(onText);
  useEffect(() => {
    write.current = onText;
  });
  useEffect(() => () => current.current?.stop(), []);

  function toggle() {
    if (listening) return current.current?.stop();
    const recognition = new (recognizer()!)();
    recognition.continuous = true;
    recognition.lang = navigator.language;
    recognition.onresult = ({ resultIndex, results }) => {
      for (let i = resultIndex; i < results.length; i++) {
        if (results[i].isFinal) write.current(results[i][0].transcript.trim());
      }
    };
    recognition.onerror = ({ error }) => {
      if (error === "not-allowed") onError(tr("Allow the microphone for this site to dictate."));
      else if (error !== "no-speech" && error !== "aborted") onError(tr("Dictation stopped. Try again."));
    };
    recognition.onend = () => setListening(false);
    recognition.start();
    current.current = recognition;
    setListening(true);
  }

  if (!supported) return null;
  return (
    <Button
      type="button" variant={listening ? "secondary" : "ghost"} size="icon" aria-pressed={listening}
      aria-label={listening ? tr("Stop dictating") : tr("Dictate")}
      title={listening ? tr("Stop dictating") : tr("Dictate. Your browser may send the audio to its maker.")}
      onClick={toggle}
    >
      {listening ? <Square aria-hidden className="fill-current" /> : <Mic aria-hidden />}
    </Button>
  );
}
