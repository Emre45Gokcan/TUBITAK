"use client";

import {
  CameraIcon,
  CircleAlertIcon,
  ImagePlusIcon,
  InfoIcon,
  Loader2Icon,
  MicIcon,
  PlayIcon,
  RotateCcwIcon,
  SendIcon,
  SquareIcon,
  WifiOffIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ImagePrepareError, type PreparedImage, prepareImage } from "@/lib/browser/image-prepare";
import { useTouchDevice } from "@/lib/browser/use-touch-device";
import { type MicRecording, startMicRecording } from "@/lib/browser/mic-recorder";
import {
  COMPANION_IMAGE_TYPES,
  COMPANION_MAX_RECORDING_SECONDS,
  COMPANION_MAX_TEXT_CHARS,
  COMPANION_PHASE_LABELS,
  PREVIEW_HISTORY_LIMIT,
} from "@/lib/companion-config";
import { companionReducer, initialCompanionState, micErrorMessage } from "@/lib/companion-state";
import type { PersonaAvatar } from "@/lib/persona";
import type { CitedSource } from "@/lib/resources";
import { EMOTION_LABELS, type RobotEmotion, normalizeEmotion } from "@/lib/robot-config";
import { cn } from "@/lib/utils";
import { RobotFace } from "./robot-face";
import { SourceList } from "./source-list";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  emotion?: RobotEmotion | null;
  inputMode?: "text" | "voice" | null;
  /** Object URL of the spoken reply, kept for replay while the page is open. */
  audio?: string | null;
  /** The photo sent with a user message: a local object URL, or /api/companion/images/[id]. */
  image?: { src: string } | null;
  /** Teacher sources a reply cited (title, page or section, excerpt; validated by the server). */
  sources?: CitedSource[] | null;
  /** Teacher previews only: the agent's decision explanation for this reply. */
  agent?: { outcome: string; explanation: string } | null;
  /** Students: the reply was adapted by the teacher-supervised agent (no details). */
  adapted?: boolean;
};

type TalkResponse =
  | {
      success: true;
      sessionId: string | null;
      sessionRestarted?: boolean;
      transcript: string;
      text: string;
      emotion: string;
      audioUrl: string | null;
      imageUrl?: string | null;
      sources?: CitedSource[] | null;
      agent?: { outcome: string; explanation: string } | null;
      adapted?: boolean;
    }
  | { success: false; error: { code: string; message: string } };

const OFFLINE = "İnternet bağlantısı yok. Bağlantı geri gelince tekrar deneyebilirsin.";

let nextLocalId = 0;
const localId = () => `local-${++nextLocalId}`;

// navigator.onLine and the Network Information API (where available), read without hydration mismatches.
function subscribeNetwork(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  const connection = (navigator as { connection?: EventTarget }).connection;
  connection?.addEventListener("change", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
    connection?.removeEventListener("change", onChange);
  };
}
function networkSnapshot(): "online" | "offline" | "slow" {
  if (!navigator.onLine) return "offline";
  const connection = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return connection?.saveData || connection?.effectiveType === "2g" || connection?.effectiveType === "slow-2g"
    ? "slow"
    : "online";
}

function formatSeconds(seconds: number) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * The web robot: microphone (push-to-talk) or text in, reply text + face out, spoken reply on request.
 * "student" turns are stored in the student's session; "preview" (teacher) keeps everything in the browser.
 */
export function CompanionChat({
  mode,
  classroomId,
  assignmentId,
  personaRef,
  look,
  initialSessionId,
  initialMessages,
  imagesAllowed = false,
}: {
  mode: "student" | "preview";
  /** Required for students; a teacher's persona sandbox has none. */
  classroomId?: string;
  /** Assignment chat: the server uses the assignment's persona version and help rules. */
  assignmentId?: string;
  /** Preview only: which persona answers (see resolvePreviewPersona). */
  personaRef?: string;
  look?: PersonaAvatar;
  initialSessionId: string | null;
  initialMessages: ChatMessage[];
  /** One photo per message is allowed here (decided on the server; checked again on every send). */
  imagesAllowed?: boolean;
}) {
  const [state, dispatch] = useReducer(companionReducer, initialCompanionState);
  const [messages, setMessages] = useState(initialMessages);
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [speak, setSpeak] = useState(false);
  const [draft, setDraft] = useState("");
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [pendingImage, setPendingImage] = useState<PreparedImage | null>(null);
  const [preparingImage, setPreparingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const network = useSyncExternalStore(subscribeNetwork, networkSnapshot, () => "online" as const);
  // Phones and tablets have no Esc or Shift key to mention, and can use a camera.
  const touch = useTouchDevice();
  // Unique per instance: a hidden, still-mounted chat from another page may share the document.
  const textId = useId();

  const recording = useRef<MicRecording | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  // Phones and tablets only: opens the camera straight away, so a photo needn't be saved to the gallery first.
  const cameraInput = useRef<HTMLInputElement | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);
  const objectUrls = useRef<string[]>([]);
  const active = useRef(true);
  const busy = state.phase === "listening" || state.phase === "thinking";

  // Pages stay mounted but hidden after navigation (Cache Components): release the
  // microphone and stop speech whenever this view is hidden or removed.
  useLayoutEffect(() => {
    active.current = true;
    const audio = player.current;
    return () => {
      active.current = false;
      recording.current?.cancel();
      recording.current = null;
      audio?.pause();
      dispatch({ type: "reset" });
    };
  }, []);

  useEffect(() => {
    if (state.phase !== "listening") return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed((Date.now() - started) / 1000), 250);
    return () => clearInterval(timer);
  }, [state.phase]);

  async function play(url: string) {
    const audio = player.current;
    if (!audio || !active.current) return;
    audio.src = url;
    try {
      await audio.play();
    } catch {
      // e.g. autoplay blocked (Safari) or the format can't be played.
      dispatch({ type: "speechEnded" });
      dispatch({ type: "info", message: "Tarayıcı sesi otomatik çalmadı. Dinlemek için yanıtın altındaki ▶ düğmesine bas." });
    }
  }

  async function send(input: { kind: "text"; text: string } | { kind: "voice"; wav: Uint8Array }) {
    if (!navigator.onLine) {
      dispatch({ type: "fail", message: OFFLINE });
      return;
    }
    dispatch({ type: "send" });
    // The photo chosen when the message is sent goes with it (text or voice).
    const image = imagesAllowed ? pendingImage : null;

    const form = new FormData();
    if (classroomId) form.set("classroomId", classroomId);
    if (assignmentId) form.set("assignmentId", assignmentId);
    else if (mode === "preview" && personaRef) form.set("persona", personaRef);
    form.set("speak", speak ? "1" : "0");
    if (mode === "student" && sessionId) form.set("sessionId", sessionId);
    if (mode === "preview") {
      // Only a marker for earlier photos: a preview photo is used for its own message only.
      const history = messages
        .slice(-PREVIEW_HISTORY_LIMIT)
        .map(({ role, content, image: had }) => ({ role, content, ...(had ? { hadImage: true } : {}) }));
      form.set("history", JSON.stringify(history));
    }
    if (input.kind === "text") form.set("text", input.text);
    else form.set("audio", new Blob([new Uint8Array(input.wav)], { type: "audio/wav" }), "recording.wav");
    if (image) form.set("image", image.file);

    let body: TalkResponse | null;
    try {
      const res = await fetch("/api/companion/talk", { method: "POST", body: form, signal: AbortSignal.timeout(130_000) });
      body = (await res.json().catch(() => null)) as TalkResponse | null;
      if (!res.ok || !body?.success) {
        dispatch({
          type: "fail",
          message: body && !body.success ? body.error.message : `Sunucu hatası (${res.status}). Tekrar dene.`,
        });
        return;
      }
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      dispatch({
        type: "fail",
        message: !navigator.onLine
          ? OFFLINE
          : timedOut
            ? "Yanıt çok uzun sürdü. Biraz sonra tekrar dene."
            : "Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.",
      });
      return;
    }

    const emotion = normalizeEmotion(body.emotion);
    const reply: ChatMessage = {
      id: localId(),
      role: "assistant",
      content: body.text,
      emotion,
      sources: body.sources ?? null,
      agent: body.agent ?? null,
      adapted: Boolean(body.adapted),
    };
    const said: ChatMessage[] =
      body.transcript || image
        ? [{ id: localId(), role: "user", content: body.transcript, inputMode: input.kind, image: image ? { src: image.url } : null }]
        : [];
    if (image) {
      // The preview URL now shows the sent photo; it is released with the conversation.
      objectUrls.current.push(image.url);
      setPendingImage(null);
    }
    // The teacher changed the assignment: the server started a new session under the new settings.
    const restarted = Boolean(body.sessionRestarted);
    setMessages((prev) => [...(restarted ? [] : prev), ...said, reply]);
    if (mode === "student" && body.sessionId) setSessionId(body.sessionId);
    if (input.kind === "text") setDraft("");
    const noteRestart = () => {
      if (restarted) {
        dispatch({ type: "info", message: "Öğretmenin bu ödevi güncelledi; yeni ayarlarla yeni bir konuşma başladı." });
      }
    };

    if (!body.audioUrl || !active.current) {
      dispatch({ type: "reply", emotion, speaking: false });
      noteRestart();
      return;
    }
    try {
      const res = await fetch(body.audioUrl);
      if (!res.ok) throw new Error(`audio ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      objectUrls.current.push(url);
      setMessages((prev) => prev.map((m) => (m.id === reply.id ? { ...m, audio: url } : m)));
      dispatch({ type: "reply", emotion, speaking: true });
      noteRestart();
      await play(url);
    } catch {
      dispatch({ type: "reply", emotion, speaking: false });
      dispatch({ type: "info", message: "Sesli yanıt yüklenemedi; yanıtı yazılı olarak görebilirsin." });
    }
  }

  async function startListening() {
    if (state.phase === "speaking") {
      player.current?.pause();
      dispatch({ type: "speechEnded" });
    } else if (state.phase !== "idle") {
      return;
    }
    dispatch({ type: "listen" });
    setElapsed(0);
    setLevel(0);
    try {
      const rec = await startMicRecording({
        maxSeconds: COMPANION_MAX_RECORDING_SECONDS,
        onLevel: setLevel,
        // At the limit the recording is sent as is (with the settings of that moment).
        onLimit: () => void finishLatest.current(),
      });
      if (!active.current) {
        rec.cancel();
        return;
      }
      recording.current = rec;
    } catch (error) {
      dispatch({ type: "fail", message: micErrorMessage(error) });
    }
  }

  async function finishListening() {
    const rec = recording.current;
    recording.current = null;
    setLevel(0);
    if (!rec) {
      dispatch({ type: "cancel" });
      return;
    }
    const result = await rec.stop();
    if (result.silent) {
      // Like the desktop simulator: a silent recording is never sent.
      dispatch({ type: "cancel" });
      dispatch({ type: "info", message: "Seni duyamadım. Mikrofona biraz daha yakın konuşmayı dene." });
      return;
    }
    await send({ kind: "voice", wav: result.wav });
  }

  const finishLatest = useRef(finishListening);
  useEffect(() => {
    finishLatest.current = finishListening;
  });

  function cancelListening() {
    recording.current?.cancel();
    recording.current = null;
    setLevel(0);
    dispatch({ type: "cancel" });
  }

  function submitText(event?: React.FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if ((!text && !pendingImage) || busy || preparingImage) return;
    void send({ kind: "text", text });
  }

  async function chooseImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Lets the same file be chosen again after removing it.
    event.target.value = "";
    if (!file) return;
    setImageError(null);
    setPreparingImage(true);
    try {
      const prepared = await prepareImage(file);
      if (!active.current) {
        URL.revokeObjectURL(prepared.url);
        return;
      }
      setPendingImage((previous) => {
        if (previous) URL.revokeObjectURL(previous.url);
        return prepared;
      });
    } catch (error) {
      setImageError(error instanceof ImagePrepareError ? error.message : "Fotoğraf hazırlanamadı. Başka bir fotoğraf dene.");
    } finally {
      setPreparingImage(false);
    }
  }

  function removeImage() {
    if (pendingImage) URL.revokeObjectURL(pendingImage.url);
    setPendingImage(null);
    setImageError(null);
  }

  function replay(message: ChatMessage) {
    if (!message.audio || busy) return;
    player.current?.pause();
    dispatch({ type: "speechEnded" });
    dispatch({ type: "play", emotion: message.emotion ?? "neutral" });
    void play(message.audio);
  }

  function newConversation() {
    player.current?.pause();
    for (const url of objectUrls.current) URL.revokeObjectURL(url);
    objectUrls.current = [];
    setMessages([]);
    setSessionId(null);
    dispatch({ type: "reset" });
  }

  const statusLabel = COMPANION_PHASE_LABELS[state.phase];

  return (
    <div
      className="grid gap-6 md:grid-cols-[minmax(0,15rem)_1fr] lg:grid-cols-[minmax(0,22rem)_1fr]"
      onKeyDown={(event) => {
        if (event.key === "Escape" && state.phase === "listening") cancelListening();
      }}
    >
      <section aria-label="Robot" className="grid content-start gap-4">
        {/* Smaller on phones so the conversation stays close to the controls; fills its column from tablets up. */}
        <div className="relative mx-auto w-full max-w-44 overflow-hidden rounded-2xl sm:max-w-64 md:max-w-none">
          <RobotFace emotion={state.emotion} phase={state.phase} look={look} />
        </div>
        <p role="status" aria-live="polite" className="text-center text-sm font-medium" data-testid="companion-status">
          {statusLabel}
          {state.phase === "listening" &&
            ` ${formatSeconds(elapsed)} / ${formatSeconds(COMPANION_MAX_RECORDING_SECONDS)}`}
        </p>

        {state.phase === "listening" && (
          <div
            className="h-2 overflow-hidden rounded-full bg-muted"
            role="meter"
            aria-label="Mikrofon seviyesi"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(level * 100)}
          >
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${level * 100}%` }} />
          </div>
        )}

        <div className="flex flex-wrap justify-center gap-2">
          {state.phase === "listening" ? (
            <>
              <Button type="button" size="lg" onClick={() => void finishListening()} aria-pressed="true">
                <SquareIcon aria-hidden />
                Bitir ve gönder
              </Button>
              <Button type="button" size="lg" variant="outline" onClick={cancelListening}>
                <XIcon aria-hidden />
                İptal
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="lg"
              onClick={() => void startListening()}
              disabled={state.phase === "thinking" || network === "offline"}
              aria-pressed="false"
            >
              {state.phase === "thinking" ? <Loader2Icon className="animate-spin" aria-hidden /> : <MicIcon aria-hidden />}
              Mikrofonla konuş
            </Button>
          )}
        </div>
        <p className="text-center text-xs text-muted-foreground">
          En fazla {COMPANION_MAX_RECORDING_SECONDS} saniye. Kaydı bitirince gönderilir
          {touch ? "." : "; Esc ile iptal edebilirsin."}
        </p>

        <label className="flex items-start gap-2 rounded-lg border p-3 text-sm">
          <input
            type="checkbox"
            role="switch"
            checked={speak}
            onChange={(event) => setSpeak(event.target.checked)}
            className="mt-0.5 accent-primary"
          />
          <span className="grid gap-0.5">
            <span className="font-medium">Sesli yanıt</span>
            <span className="text-xs text-muted-foreground">
              {speak
                ? "Yanıtlar sesli de okunur."
                : "Kapalı: yanıtlar yalnızca yazılı gelir (daha hızlı ve daha az veri kullanır)."}
            </span>
          </span>
        </label>
      </section>

      <section aria-label="Konuşma" className="grid min-w-0 content-start gap-4">
        {network === "offline" && (
          <Alert variant="destructive">
            <WifiOffIcon />
            <AlertDescription>{OFFLINE}</AlertDescription>
          </Alert>
        )}
        {network === "slow" && speak && (
          <Alert>
            <InfoIcon />
            <AlertDescription>Bağlantın yavaş görünüyor. Sesli yanıtı kapatman önerilir.</AlertDescription>
          </Alert>
        )}
        {state.notice && (
          <Alert variant={state.notice.tone === "error" ? "destructive" : "default"} data-testid="companion-notice">
            {state.notice.tone === "error" ? <CircleAlertIcon /> : <InfoIcon />}
            <AlertDescription className="flex flex-wrap items-start justify-between gap-2">
              <span>{state.notice.message}</span>
              <button
                type="button"
                onClick={() => dispatch({ type: "dismiss" })}
                className="text-xs underline underline-offset-2"
              >
                Kapat
              </button>
            </AlertDescription>
          </Alert>
        )}

        <ol
          role="log"
          aria-live="polite"
          aria-label="Konuşma metni"
          className="grid max-h-[60dvh] min-h-40 content-start gap-3 overflow-y-auto rounded-xl border p-3 md:max-h-[28rem]"
          data-testid="companion-log"
        >
          {messages.length === 0 && (
            <li className="text-sm text-muted-foreground">
              Bir soru yaz ya da mikrofonla konuş. Örneğin: “Bir fonksiyonun grafiğini nasıl yorumlarım?”
            </li>
          )}
          {messages.map((m) => (
            <li
              key={m.id}
              className={cn(
                "grid max-w-[85%] gap-1 rounded-xl px-3 py-2 text-sm",
                m.role === "user" ? "justify-self-end bg-muted" : "justify-self-start ring-1 ring-foreground/10",
              )}
              data-role={m.role}
            >
              <span className="text-xs text-muted-foreground">
                {m.role === "user"
                  ? m.inputMode === "voice"
                    ? "Sen (sesli)"
                    : "Sen"
                  : `Robot${m.emotion ? ` · ${EMOTION_LABELS[m.emotion]}` : ""}`}
              </span>
              {m.image && (
                <a href={m.image.src} target="_blank" rel="noreferrer" className="block justify-self-start">
                  {/* Private photo (object URL or authorized route): not for the image optimizer. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={m.image.src}
                    alt="Gönderilen fotoğraf"
                    className="max-h-60 w-auto max-w-full rounded-lg border bg-background object-contain"
                  />
                </a>
              )}
              {m.content && <span className="whitespace-pre-line break-words">{m.content}</span>}
              {m.role === "assistant" && m.sources && <SourceList sources={m.sources} />}
              {m.role === "assistant" && m.adapted && !m.agent && (
                <span
                  className="justify-self-start rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground"
                  title="Öğretmeninin izin verdiği şekilde, bu oturumdaki mesajlarına göre uyarlanmış yardım. Bir not ya da değerlendirme değildir."
                  data-testid="reply-adapted"
                >
                  Uyarlanmış yardım
                </span>
              )}
              {m.role === "assistant" && m.agent && (
                <p className="border-t pt-1.5 text-xs text-muted-foreground" data-testid="preview-agent-decision">
                  Ajan kararı ({m.agent.outcome === "adapted" ? "uyarlandı" : "sabit persona"}): {m.agent.explanation}
                </p>
              )}
              {m.audio && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="justify-self-start"
                  onClick={() => replay(m)}
                  disabled={busy}
                >
                  <PlayIcon aria-hidden />
                  Tekrar dinle
                </Button>
              )}
            </li>
          ))}
          {state.phase === "thinking" && (
            <li className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              Robot yanıtı hazırlıyor…
            </li>
          )}
        </ol>

        <form onSubmit={submitText} className="grid gap-2">
          {imagesAllowed && (pendingImage || preparingImage || imageError) && (
            <div className="flex items-start gap-3 rounded-lg border p-2" data-testid="image-pending">
              {pendingImage && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={pendingImage.url}
                  alt="Gönderilecek fotoğrafın önizlemesi"
                  className="size-20 shrink-0 rounded-md border bg-background object-contain sm:size-24"
                />
              )}
              <div className="grid min-w-0 flex-1 justify-items-start gap-1.5 text-xs">
                {preparingImage && (
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
                    Fotoğraf hazırlanıyor…
                  </span>
                )}
                {pendingImage && (
                  <span>
                    Fotoğraf hazır ({pendingImage.width}×{pendingImage.height}). Sorunu yazıp ya da söyleyip gönder; bu
                    fotoğraf mesajınla birlikte gider.
                  </span>
                )}
                {imageError && (
                  <span role="alert" className="text-destructive">
                    {imageError}
                  </span>
                )}
                {(pendingImage || imageError) && (
                  <Button type="button" variant="outline" size="xs" onClick={removeImage} disabled={busy}>
                    <XIcon aria-hidden />
                    {pendingImage ? "Fotoğrafı kaldır" : "Kapat"}
                  </Button>
                )}
              </div>
            </div>
          )}
          <Label htmlFor={textId}>Yazarak konuş</Label>
          <Textarea
            id={textId}
            value={draft}
            maxLength={COMPANION_MAX_TEXT_CHARS}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submitText();
              }
            }}
            enterKeyHint="send"
            placeholder={
              (imagesAllowed ? `Mesajını yaz ya da fotoğraf ${touch ? "çek" : "ekle"}…` : "Mesajını yaz…") +
              (touch ? "" : " (Enter gönderir, Shift+Enter yeni satır)")
            }
            disabled={busy}
            aria-describedby={`${textId}-hint`}
          />
          <span id={`${textId}-hint`} className="-mt-1 justify-self-end text-xs text-muted-foreground tabular-nums">
            {draft.length}/{COMPANION_MAX_TEXT_CHARS}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {imagesAllowed && (
              <>
                <input
                  ref={fileInput}
                  type="file"
                  accept={COMPANION_IMAGE_TYPES.join(",")}
                  className="hidden"
                  tabIndex={-1}
                  aria-hidden
                  onChange={(event) => void chooseImage(event)}
                  data-testid="image-input"
                />
                {touch && (
                  <>
                    {/* `capture` opens the rear camera; the photo then goes through the same preparation
                        (rotation, size, no EXIF) as one from the gallery. */}
                    <input
                      ref={cameraInput}
                      type="file"
                      accept={COMPANION_IMAGE_TYPES.join(",")}
                      capture="environment"
                      className="hidden"
                      tabIndex={-1}
                      aria-hidden
                      onChange={(event) => void chooseImage(event)}
                      data-testid="camera-input"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => cameraInput.current?.click()}
                      disabled={busy || preparingImage}
                    >
                      <CameraIcon aria-hidden />
                      {pendingImage ? "Yeniden çek" : "Fotoğraf çek"}
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => fileInput.current?.click()}
                  disabled={busy || preparingImage}
                >
                  <ImagePlusIcon aria-hidden />
                  {touch ? "Galeri" : pendingImage ? "Fotoğrafı değiştir" : "Fotoğraf ekle"}
                </Button>
              </>
            )}
            {mode === "student" && messages.length > 0 && (
              <Button type="button" variant="ghost" onClick={newConversation} disabled={busy}>
                <RotateCcwIcon aria-hidden />
                Yeni konuşma
              </Button>
            )}
            <Button
              type="submit"
              className="ml-auto"
              disabled={busy || preparingImage || (!draft.trim() && !pendingImage) || network === "offline"}
            >
              <SendIcon aria-hidden />
              Gönder
            </Button>
          </div>
          {imagesAllowed && (
            <p className="text-xs text-muted-foreground">
              Mesaj başına bir fotoğraf (JPEG, PNG veya WebP). Büyük fotoğraflar gönderilmeden önce küçültülür; konum
              ve kamera bilgileri silinir. Fotoğrafta yüzün, adın ya da okul numaran görünmesin.{" "}
              {mode === "student"
                ? "Fotoğraf konuşmanla birlikte saklanır ve konuşmayla birlikte silinir."
                : "Önizleme fotoğrafları kaydedilmez ve yalnızca gönderildikleri mesajda kullanılır."}
            </p>
          )}
        </form>
      </section>

      {/* Spoken replies; leaving the page or the end of playback returns the face to "ready". */}
      <audio
        ref={player}
        className="hidden"
        onEnded={() => dispatch({ type: "speechEnded" })}
        onError={() => dispatch({ type: "speechEnded" })}
      />
    </div>
  );
}
