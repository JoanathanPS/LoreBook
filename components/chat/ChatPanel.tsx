"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import {
  AudioLines,
  AlertCircle,
  ArrowUp,
  Check,
  Copy,
  ExternalLink,
  FileText,
  GraduationCap,
  Mic,
  Paperclip,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Upload,
  X,
  Sparkles,
  Layers,
  FileQuestion,
  ScrollText,
  Sigma,
  Clapperboard,
} from "lucide-react";
import { artifactHref } from "@/lib/study/artifact-links";
import { SimpleMarkdown } from "@/components/study/SimpleMarkdown";
import { GENERAL_KNOWLEDGE_LABEL } from "@/lib/chat/general";
import { PdfViewer } from "@/components/document/PdfViewer";
import { SourcePlayer } from "@/components/document/SourcePlayer";
import type { PlayerSource } from "@/lib/media/player-source";
import { SlideViewer, type SlideChunk } from "@/components/document/SlideViewer";
import { DocumentReader } from "@/components/document/DocumentReader";
import { useShell } from "@/components/app/AppShell";
import type { ChatSource } from "@/app/api/chat/route";
import { readableApiError } from "@/lib/api-error";
import { courseLineVar } from "@/lib/course-color";
import {
  generatePromptSuggestions,
  type ConceptItem,
  type SourceDoc,
} from "./suggestions";
import { loadingLines } from "./loading-lines";
import { MadeMenu } from "./MadeMenu";
import { ChatUploadCard, useChatUploads } from "./ChatUploadCard";
import { ACCEPT_ATTRIBUTE } from "@/lib/ingest/detect-type";
import { pastedSyllabusKind } from "@/lib/syllabus/classify";
import { normalizeCitations } from "@/lib/chat/citations";
import type { MadeItem, PickUp } from "@/lib/chat/made";
import styles from "./ChatPanel.module.css";

interface ActiveDocPreview {
  documentId: string;
  documentTitle: string;
  type?: string;
  pageRef?: number | null;
  timestampRef?: number | null;
}

interface SpeechRecognitionLike {
  start(): void;
  stop(): void;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: unknown) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: unknown) => void) | null;
}

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function formatTimestamp(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function citationLocator(s: ChatSource): string | null {
  if (s.timestampRef !== null) return formatTimestamp(s.timestampRef);
  if (s.pageRef !== null) return `p. ${s.pageRef}`;
  return null;
}

function citationLabel(s: ChatSource): string {
  const locator = citationLocator(s);
  return locator ? `${s.documentTitle}, ${locator}` : s.documentTitle;
}

function messageText(m: UIMessage): string {
  return normalizeCitations(
    m.parts
      .filter((p) => p.type === "text")
      .map((p) => (p as { text: string }).text)
      .join(""),
  );
}

const RATES = [1, 1.25, 1.5, 0.75] as const;

type MakeKind = "flashcard_deck" | "quiz" | "summary" | "formula_sheet" | "reel";

const MAKE_KINDS = [
  { kind: "flashcard_deck" as MakeKind, label: "Flashcards", hint: "Cards you review on a schedule", icon: Layers },
  { kind: "quiz" as MakeKind, label: "Quiz", hint: "Multiple choice, marked instantly", icon: FileQuestion },
  { kind: "summary" as MakeKind, label: "Summary", hint: "The key ideas on one page", icon: ScrollText },
  { kind: "formula_sheet" as MakeKind, label: "Formula sheet", hint: "Every formula, explained", icon: Sigma },
  { kind: "reel" as MakeKind, label: "Reel", hint: "Swipeable bite-size cards", icon: Clapperboard },
];

const MAKE_LABEL = Object.fromEntries(MAKE_KINDS.map((k) => [k.kind, k.label])) as Record<MakeKind, string>;

export function ChatPanel({
  courseId,
  courseName,
  documents: savedDocuments,
  concepts = [],
  threadId: initialThreadId,
  threadTitle,
  initialMessages = [],
  initialInput = "",
  initialTutor = false,
  made = [],
  pickUp = [],
}: {
  courseId: string;
  courseName: string;
  documents: SourceDoc[];
  concepts?: ConceptItem[];
  threadId: string | null;
  threadTitle: string | null;
  initialMessages?: UIMessage[];
  /** Prefilled question, e.g. from the line map's "Ask about this". */
  initialInput?: string;
  initialTutor?: boolean;
  /** Everything made in this course, for the header's Made menu. */
  made?: MadeItem[];
  /** What to do next (due cards, a quiz to retry), shown on a new chat. */
  pickUp?: PickUp[];
}) {
  const shell = useShell();
  const [input, setInput] = useState(initialInput);
  const [tutorMode, setTutorMode] = useState(initialTutor);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [rate, setRate] = useState<number>(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [promptSeed, setPromptSeed] = useState(0);
  const [title, setTitle] = useState(threadTitle);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  // The thread id is fixed for this component's life: a new chat mints one
  // up front and the server creates the row with the first message.
  const [threadId] = useState(() => initialThreadId ?? crypto.randomUUID());
  const isNewThread = useRef(initialThreadId === null);
  const draftRef = useRef<string | null>(null);

  const [transport] = useState(
    () => new DefaultChatTransport({ api: "/api/chat", body: () => ({ courseId, threadId }) }),
  );
  const { messages, sendMessage, status, error, stop, regenerate, setMessages } = useChat({
    id: threadId,
    transport,
    messages: initialMessages,
    onFinish: ({ isError, isAbort }) => {
      // The server names a new chat after its first answer; pick that up
      // without a refresh, which would remount this chat mid-conversation.
      if (isNewThread.current && !isError && !isAbort) {
        isNewThread.current = false;
        void pollTitle();
      }
    },
  });

  const pending = status === "submitted" || status === "streaming";

  async function pollTitle() {
    for (const wait of [1200, 2500, 4000]) {
      await new Promise((r) => setTimeout(r, wait));
      try {
        const res = await fetch(`/api/chat/threads/${threadId}`, { cache: "no-store" });
        if (!res.ok) return;
        const t = (await res.json()) as { title: string; updated_at: string };
        setTitle(t.title);
        shell.upsertThread({ id: threadId, courseId, title: t.title, updatedAt: t.updated_at });
        // Stop once the model's name replaces the title drafted from the question.
        const question = draftRef.current ?? "";
        if (!question.startsWith(t.title.replace(/…$/, ""))) return;
      } catch {
        return;
      }
    }
  }
  /* ---- files and syllabuses handed to the chat ---- */
  const [uploads, setUploads] = useChatUploads(threadId);
  const [newDocs, setNewDocs] = useState<SourceDoc[]>([]);
  const [dropping, setDropping] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const documents = [...savedDocuments, ...newDocs.filter((n) => !savedDocuments.some((d) => d.id === n.id))];

  function takeFiles(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    stickToBottom.current = true;
    setUploads((prev) => [...prev, ...files.map((file) => ({ key: crypto.randomUUID(), file }))]);
  }
  const closeUpload = (key: string) => setUploads((prev) => prev.filter((u) => u.key !== key));

  const readyDocs = documents.filter((d) => d.status === "ready");
  const suggestions = generatePromptSuggestions(courseName, documents, concepts, tutorMode, promptSeed);

  useEffect(() => setVoiceSupported(getSpeechRecognition() !== null), []);
  useEffect(() => setTitle(threadTitle), [threadTitle]);

  // Keep the newest text in view while streaming, unless the reader scrolled up.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onScroll = () => {
      stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (stickToBottom.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, status, uploads.length]);

  // Auto-grow the composer up to ~8 lines.
  useLayoutEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 220)}px`;
  }, [input]);

  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  /* ---- make study material from the conversation ---- */
  const [makeOpen, setMakeOpen] = useState(false);
  const [making, setMaking] = useState<MakeKind | null>(null);
  const [makeError, setMakeError] = useState<string | null>(null);

  useEffect(() => {
    if (!makeOpen) return;
    const close = () => setMakeOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [makeOpen]);

  async function make(kind: MakeKind) {
    setMakeOpen(false);
    setMakeError(null);
    // Focus on what's being discussed: typed text, else the chat's topic, else the whole course.
    const lastQuestion = [...messages].reverse().find((m) => m.role === "user");
    const topic = input.trim() || (lastQuestion ? messageText(lastQuestion) : "") || title || "";
    const threadExists = messages.some((m) => m.role === "user");
    setMaking(kind);
    stickToBottom.current = true;
    try {
      const res = await fetch(kind === "reel" ? "/api/reels" : "/api/artifacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          courseId,
          courseName,
          kind,
          topic: topic || undefined,
          threadId: threadExists ? threadId : undefined,
        }),
      });
      const body = (await res.json().catch(() => null)) as { id?: string; title?: string; error?: string } | null;
      if (!res.ok || !body?.id) {
        throw new Error(
          body?.error ??
            (res.status === 429 ? "You hit the hourly limit for making things. Try again soon." : "Could not make that. Try again."),
        );
      }
      const madeId = body.id;
      const madeTitle = body.title ?? MAKE_LABEL[kind];
      setMadeItems((prev) => [
        { id: madeId, kind, title: madeTitle, status: "ready", createdAt: new Date().toISOString(), mine: true },
        ...prev,
      ]);
      setMessages((prev) => [
        ...prev,
        {
          id: `made-${madeId}`,
          role: "assistant",
          parts: [{ type: "text", text: `Made ${madeTitle}.` }],
          metadata: { artifact: { id: madeId, kind, title: madeTitle } },
        },
      ]);
      if (input.trim() && input.trim() === topic) setInput("");
    } catch (e) {
      setMakeError(e instanceof Error ? e.message : "Could not make that.");
    } finally {
      setMaking(null);
    }
  }

  function send(text: string, opts?: { tutor?: boolean }) {
    const clean = text.trim();
    if (!clean || pending) return;
    const firstMessage = isNewThread.current && messages.length === 0;
    stickToBottom.current = true;
    sendMessage(
      { text: clean },
      { body: { courseId, threadId, tutorMode: opts?.tutor ?? tutorMode, newThread: firstMessage } },
    );
    if (firstMessage) {
      const draft = clean.length > 60 ? `${clean.slice(0, 57)}…` : clean;
      draftRef.current = clean.replace(/\s+/g, " ");
      setTitle(draft);
      shell.upsertThread({ id: threadId, courseId, title: draft, updatedAt: new Date().toISOString() });
      // Swap the URL to the thread without remounting this component.
      window.history.replaceState(null, "", `/chat/${courseId}/${threadId}`);
    }
  }

  /** A pasted syllabus or course list gets a card that offers to set it up; anything else is a question. */
  function submitInput() {
    if (pending) return;
    const text = input;
    if (pastedSyllabusKind(text)) {
      stickToBottom.current = true;
      setUploads((prev) => [...prev, { key: crypto.randomUUID(), text }]);
    } else send(text);
    setInput("");
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    submitInput();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submitInput();
    }
  }

  function toggleTutorMode() {
    const turningOn = !tutorMode;
    setTutorMode(turningOn);
    if (turningOn && messages.length === 0) send("Start tutoring me on this material.", { tutor: true });
    textareaRef.current?.focus();
  }

  function toggleListening() {
    const Ctor = getSpeechRecognition();
    if (!Ctor) return;
    setVoiceError(null);
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const recognition = new Ctor();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const result = event as { results: { transcript: string }[][] };
      const transcript = result.results?.[0]?.[0]?.transcript ?? "";
      setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    recognition.onerror = (event) => {
      const err = (event as { error?: string }).error ?? "unknown";
      setVoiceError(
        err === "not-allowed" || err === "service-not-allowed"
          ? "Microphone access is blocked. Allow it in your browser's site settings."
          : err === "network"
            ? "Voice input needs a connection your browser is blocking (Brave Shields does this)."
            : err === "no-speech"
              ? "Didn't catch that. Try again."
              : `Voice input stopped (${err}).`,
      );
      setListening(false);
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setVoiceError("Couldn't start voice input.");
    }
  }

  function speakFrom(id: string, text: string, atRate: number) {
    if (!text.trim()) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/\[(\d+)\]/g, ""));
    u.rate = atRate;
    u.onend = () => {
      setSpeakingId((cur) => (cur === id ? null : cur));
      setPaused(false);
    };
    setSpeakingId(id);
    setPaused(false);
    window.speechSynthesis.speak(u);
  }

  function togglePlay(id: string, text: string) {
    if (speakingId !== id) return speakFrom(id, text, rate);
    if (paused) {
      window.speechSynthesis.resume();
      setPaused(false);
    } else {
      window.speechSynthesis.pause();
      setPaused(true);
    }
  }

  function cycleRate(id: string, text: string) {
    const next = RATES[(RATES.indexOf(rate as (typeof RATES)[number]) + 1) % RATES.length];
    setRate(next);
    if (speakingId === id) speakFrom(id, text, next);
  }

  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1400);
    } catch {
      /* clipboard blocked: nothing to do */
    }
  }

  /* ---- source preview beside the chat ---- */
  const [preview, setPreview] = useState<ActiveDocPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewType, setPreviewType] = useState("pdf");
  const [previewPlayer, setPreviewPlayer] = useState<PlayerSource | null>(null);
  const [previewChunks, setPreviewChunks] = useState<SlideChunk[]>([]);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [madeItems, setMadeItems] = useState<MadeItem[]>(made);

  async function openPreview(target: ActiveDocPreview) {
    setPreview(target);
    setSourcesOpen(false);
    setPreviewLoading(true);
    setPreviewUrl(null);
    setPreviewPlayer(null);
    try {
      const res = await fetch(`/api/documents/${target.documentId}/preview`);
      if (res.ok) {
        const data = await res.json();
        setPreviewUrl(data.signedUrl ?? null);
        setPreviewPlayer(data.player ?? null);
        setPreviewType(data.type ?? target.type ?? "pdf");
        setPreviewChunks(data.chunks ?? []);
      }
    } catch (err) {
      console.error("Failed to load document preview", err);
    } finally {
      setPreviewLoading(false);
    }
  }

  useEffect(() => {
    if (!preview && !sourcesOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setPreview(null);
      setSourcesOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, sourcesOpen]);

  const empty = messages.length === 0 && !making && uploads.length === 0;
  const lastAssistantId = [...messages].reverse().find((m) => m.role === "assistant")?.id;

  const composer = (
    <form onSubmit={handleSubmit} className={styles.composer} data-tutor={tutorMode}>
      <label htmlFor="chat-input" className="sr-only">
        Message
      </label>
      <textarea
        id="chat-input"
        ref={textareaRef}
        rows={1}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={tutorMode ? "Answer, or ask for a hint" : `Ask anything about ${courseName}`}
        className={styles.textarea}
        autoFocus
      />
      <div className={styles.composerBar}>
        <button
          type="button"
          className={styles.roundBtn}
          onClick={() => fileRef.current?.click()}
          aria-label="Add a file"
          title="Add notes, a past paper, a syllabus or a course list"
        >
          <Paperclip size={17} />
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          accept={ACCEPT_ATTRIBUTE}
          data-testid="chat-file"
          onChange={(e) => {
            takeFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          className={styles.modeChip}
          data-on={tutorMode}
          aria-pressed={tutorMode}
          onClick={toggleTutorMode}
          title="Tutor mode asks you guiding questions instead of giving the answer"
        >
          <GraduationCap size={15} />
          Tutor
        </button>
        <Link
          href={`/voice?course=${courseId}`}
          className={styles.modeChip}
          title="Talk to your tutor out loud about this course"
        >
          <AudioLines size={15} />
          Talk
        </Link>
        <div className={styles.makeWrap} data-dir={messages.length === 0 ? "down" : "up"}>
          <button
            type="button"
            className={styles.modeChip}
            aria-haspopup="menu"
            aria-expanded={makeOpen}
            disabled={making !== null}
            onClick={(e) => {
              e.stopPropagation();
              setMakeOpen((o) => !o);
            }}
            title="Make flashcards, a quiz or a summary from this chat"
          >
            <Sparkles size={15} />
            {making ? "Making" : "Make"}
          </button>
          {makeOpen && (
            <div className={styles.makeMenu} role="menu" onClick={(e) => e.stopPropagation()}>
              <p className={styles.makeHint}>
                From {input.trim() ? "what you typed" : messages.length ? "this chat's topic" : "the whole course"}
              </p>
              {MAKE_KINDS.map((k) => (
                <button key={k.kind} type="button" role="menuitem" className={styles.makeItem} onClick={() => make(k.kind)}>
                  <k.icon size={16} />
                  <span>
                    <strong>{k.label}</strong>
                    <small>{k.hint}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <span className={styles.spacer} />
        {voiceSupported && (
          <button
            type="button"
            className={styles.roundBtn}
            data-on={listening}
            onClick={toggleListening}
            aria-label={listening ? "Stop voice input" : "Speak your question"}
          >
            <Mic size={17} />
          </button>
        )}
        {pending ? (
          <button type="button" className={styles.sendBtn} onClick={() => stop()} aria-label="Stop answering">
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button type="submit" className={styles.sendBtn} disabled={!input.trim()} aria-label="Send">
            <ArrowUp size={18} strokeWidth={2.4} />
          </button>
        )}
      </div>
    </form>
  );

  return (
    <div
      className={styles.wrap}
      style={{ "--line": courseLineVar(courseId) } as React.CSSProperties}
      data-preview={!!preview}
      data-dropping={dropping}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer.types).includes("Files")) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDropping(false);
        takeFiles(e.dataTransfer.files);
      }}
    >
      <div className={styles.chatCol}>
        <header className={styles.header}>
          <div className={styles.headTitle}>
            <span className={styles.headSwatch} aria-hidden />
            <span className={styles.headCourse}>{courseName}</span>
            {title && (
              <>
                <span className={styles.headSep} aria-hidden>
                  /
                </span>
                <span className={styles.headThread} title={title}>
                  {title}
                </span>
              </>
            )}
          </div>
          <div className={styles.headActions}>
            <MadeMenu items={madeItems} onRemoved={(id) => setMadeItems((prev) => prev.filter((m) => m.id !== id))} />
            <div className={styles.sourcesWrap}>
              <button
                type="button"
                className={styles.ghostBtn}
                aria-expanded={sourcesOpen}
                onClick={() => setSourcesOpen((o) => !o)}
              >
                <FileText size={15} />
                <span>
                  Sources <span className={styles.count}>{readyDocs.length}</span>
                </span>
              </button>
              {sourcesOpen && (
                <div className={styles.sourcesMenu} role="dialog" aria-label="Course sources">
                  <p className={styles.sourcesNote}>Answers cite these. Anything beyond them is labelled general knowledge.</p>
                  <ul>
                    {documents.map((doc) => (
                      <li key={doc.id}>
                        <button
                          type="button"
                          className={styles.sourceRow}
                          data-status={doc.status}
                          disabled={doc.status !== "ready"}
                          onClick={() =>
                            openPreview({ documentId: doc.id, documentTitle: doc.title, type: doc.type, pageRef: 1 })
                          }
                        >
                          <FileText size={14} />
                          <span className={styles.truncate}>{doc.title}</span>
                          {doc.status !== "ready" && <span className={styles.sourceState}>{doc.status}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <Link href="/library" className={styles.sourcesAdd}>
                    <Upload size={14} /> Add material in the library
                  </Link>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className={styles.scroller} ref={scrollerRef}>
          {empty ? (
            <div className={styles.welcome}>
              <h1 className={styles.greeting}>
                What should we learn from <span className={styles.greetCourse}>{courseName}</span>?
              </h1>
              <p className={styles.welcomeSub}>
                {readyDocs.length > 0
                  ? `Answers come from your ${readyDocs.length} ${readyDocs.length === 1 ? "source" : "sources"}, with the page each claim came from.`
                  : "No notes yet, so answers come from general knowledge and say so. Add a PDF, slides or a recording and they'll cite it page by page."}
              </p>
              {composer}
              {pickUp.length > 0 && (
                <div className={styles.pickUp} aria-label="Pick up where you left off">
                  {pickUp.map((p, i) => (
                    <Link
                      key={p.id}
                      href={p.href}
                      className={styles.pickChip}
                      data-kind={p.kind}
                      style={{ animationDelay: `${40 + i * 40}ms` }}
                    >
                      {p.label}
                    </Link>
                  ))}
                </div>
              )}
              {readyDocs.length > 0 ? (
                <div className={styles.suggestions}>
                  {suggestions.map((s, i) => (
                    <button
                      key={s.id}
                      type="button"
                      className={styles.suggestion}
                      style={{ animationDelay: `${60 + i * 40}ms` }}
                      onClick={() => send(s.prompt)}
                      title={s.prompt}
                    >
                      {s.title}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={styles.shuffle}
                    onClick={() => setPromptSeed((n) => n + 3)}
                    aria-label="Show other suggestions"
                  >
                    <RefreshCw size={14} />
                  </button>
                </div>
              ) : (
                <button type="button" className={styles.uploadCta} onClick={() => fileRef.current?.click()}>
                  <Upload size={16} /> Upload notes, a past paper or your syllabus
                </button>
              )}
            </div>
          ) : (
            <ol className={styles.thread}>
              {messages.map((message) => {
                const text = messageText(message);
                const made = (message.metadata as { artifact?: { id: string; kind: MakeKind; title: string } } | undefined)
                  ?.artifact;
                if (made) {
                  const k = MAKE_KINDS.find((x) => x.kind === made.kind) ?? MAKE_KINDS[0];
                  return (
                    <li key={message.id} className={styles.botTurn}>
                      <span className={styles.station} aria-hidden />
                      <Link href={artifactHref(made.kind, made.id)} className={styles.madeCard}>
                        <span className={styles.madeIcon}>
                          <k.icon size={18} />
                        </span>
                        <span className={styles.madeText}>
                          <small>{k.label} ready</small>
                          <strong>{made.title}</strong>
                        </span>
                        <span className={styles.madeOpen}>Open</span>
                      </Link>
                    </li>
                  );
                }
                if (message.role === "user") {
                  return (
                    <li key={message.id} className={styles.userTurn}>
                      <div className={styles.userText}>{text}</div>
                    </li>
                  );
                }
                const meta = message.metadata as { sources?: ChatSource[]; general?: boolean } | undefined;
                const sources = meta?.sources ?? [];
                // Answers mark what goes beyond the notes; show that as a label, not as text.
                const gkAt = text.indexOf(GENERAL_KNOWLEDGE_LABEL);
                const notesPart = gkAt >= 0 ? text.slice(0, gkAt).trim() : text;
                const generalPart = gkAt >= 0 ? text.slice(gkAt + GENERAL_KNOWLEDGE_LABEL.length).trim() : "";
                const byIndex = new Map(sources.map((s) => [s.index, s]));
                const cited = new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])));
                const used = sources.filter((s) => cited.has(s.index));
                const streamingThis = status === "streaming" && message.id === lastAssistantId;
                return (
                  <li key={message.id} className={styles.botTurn}>
                    <span className={styles.station} data-live={streamingThis} aria-hidden />
                    <div className={styles.botBody}>
                      <div className={styles.answer}>
                        {meta?.general && <p className={styles.generalLabel}>From general knowledge, not your notes</p>}
                        <SimpleMarkdown
                          text={meta?.general ? text : notesPart}
                          renderCitation={(n) => {
                            const s = byIndex.get(n);
                            if (!s) return `[${n}]`;
                            return (
                              <button
                                type="button"
                                className={styles.cite}
                                title={citationLabel(s)}
                                aria-label={`Source ${n}: ${citationLabel(s)}`}
                                onClick={() =>
                                  openPreview({
                                    documentId: s.documentId,
                                    documentTitle: s.documentTitle,
                                    pageRef: s.pageRef,
                                    timestampRef: s.timestampRef,
                                  })
                                }
                              >
                                {n}
                              </button>
                            );
                          }}
                        />
                        {generalPart && (
                          <>
                            <p className={styles.generalLabel}>From general knowledge, not your notes</p>
                            <SimpleMarkdown text={generalPart} />
                          </>
                        )}
                      </div>

                      {used.length > 0 && !streamingThis && (
                        <ul className={styles.stations} aria-label="Sources for this answer">
                          {used.map((s) => (
                            <li key={s.index}>
                              <a
                                href={
                                  s.timestampRef !== null
                                    ? `/document/${s.documentId}?t=${Math.floor(s.timestampRef)}`
                                    : `/document/${s.documentId}${s.pageRef !== null ? `?page=${s.pageRef}` : ""}`
                                }
                                className={styles.stationChip}
                                onClick={(e) => {
                                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                                  e.preventDefault();
                                  openPreview({
                                    documentId: s.documentId,
                                    documentTitle: s.documentTitle,
                                    pageRef: s.pageRef,
                                    timestampRef: s.timestampRef,
                                  });
                                }}
                              >
                                <span className={styles.chipNum}>{s.index}</span>
                                <span className={styles.truncate}>{s.documentTitle}</span>
                                {citationLocator(s) && <span className={styles.chipLoc}>{citationLocator(s)}</span>}
                                {!s.addedByYou && <span className={styles.chipLoc}>· classmate</span>}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}

                      {text.trim() && !streamingThis && (
                        <div className={styles.actions}>
                          <button
                            type="button"
                            className={styles.actionBtn}
                            onClick={() => copy(message.id, text)}
                            aria-label="Copy answer"
                            title="Copy"
                          >
                            {copiedId === message.id ? <Check size={15} /> : <Copy size={15} />}
                          </button>
                          <button
                            type="button"
                            className={styles.actionBtn}
                            onClick={() => togglePlay(message.id, text)}
                            aria-label={speakingId === message.id && !paused ? "Pause reading" : "Read aloud"}
                            title="Read aloud"
                          >
                            {speakingId === message.id && !paused ? <Pause size={15} /> : <Play size={15} />}
                          </button>
                          {speakingId === message.id && (
                            <button
                              type="button"
                              className={styles.rateBtn}
                              onClick={() => cycleRate(message.id, text)}
                              aria-label="Change reading speed"
                            >
                              {rate}×
                            </button>
                          )}
                          {message.id === lastAssistantId && !pending && (
                            <button
                              type="button"
                              className={styles.actionBtn}
                              onClick={() =>
                                regenerate({ body: { courseId, threadId, tutorMode, newThread: false } })
                              }
                              aria-label="Answer again"
                              title="Answer again"
                            >
                              <RotateCcw size={15} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
              {uploads.map((u) => (
                <li key={u.key} className={styles.botTurn}>
                  <span className={styles.station} aria-hidden />
                  <ChatUploadCard
                    upload={u}
                    course={{ id: courseId, name: courseName }}
                    onSource={(d) => setNewDocs((prev) => [...prev, { ...d, status: "ready" }])}
                    onSendAsMessage={(text) => {
                      closeUpload(u.key);
                      send(text);
                    }}
                    onDismiss={() => closeUpload(u.key)}
                  />
                </li>
              ))}
              {making && (
                <li className={styles.botTurn} aria-live="polite">
                  <span className={styles.station} data-live="true" aria-hidden />
                  <div className={styles.thinking}>
                    <span className={styles.track} aria-hidden>
                      <span className={styles.train} />
                    </span>
                    Making {MAKE_LABEL[making].toLowerCase()} from your sources
                  </div>
                </li>
              )}
              {status === "submitted" && (
                <li className={styles.botTurn} aria-live="polite">
                  <span className={styles.station} data-live="true" aria-hidden />
                  <div className={styles.thinking}>
                    <span className={styles.track} aria-hidden>
                      <span className={styles.train} />
                    </span>
                    <LoadingLine courseName={courseName} />
                  </div>
                </li>
              )}
            </ol>
          )}
          <div ref={endRef} />
        </div>

        {(voiceError || error || makeError) && (
          <p className={styles.error} role="alert">
            <AlertCircle size={14} />
            {makeError ?? voiceError ?? readableApiError(error?.message ?? "")}
          </p>
        )}

        {!empty && (
          <div className={styles.dock}>
            {composer}
            <p className={styles.disclaimer}>Answers use only this course&apos;s material. Check the cited page.</p>
          </div>
        )}
      </div>

      {preview && (
        <aside className={styles.inspector} aria-label={`Source: ${preview.documentTitle}`}>
          <div className={styles.inspectorHead}>
            <FileText size={15} />
            <span className={styles.inspectorTitle} title={preview.documentTitle}>
              {preview.documentTitle}
            </span>
            {preview.pageRef ? <span className={styles.badge}>p. {preview.pageRef}</span> : null}
            {preview.timestampRef != null && <span className={styles.badge}>{formatTimestamp(preview.timestampRef)}</span>}
            {previewUrl && (
              <a href={previewUrl} target="_blank" rel="noreferrer" className={styles.iconBtn} aria-label="Open the full file">
                <ExternalLink size={15} />
              </a>
            )}
            <button type="button" onClick={() => setPreview(null)} className={styles.iconBtn} aria-label="Close source">
              <X size={17} />
            </button>
          </div>
          <div className={styles.inspectorBody}>
            {previewLoading ? (
              <div className={styles.inspectorState}>
                <span className={styles.track} aria-hidden>
                  <span className={styles.train} />
                </span>
                Opening at the cited page
              </div>
            ) : previewType === "pdf" && previewUrl ? (
              <PdfViewer
                key={`${previewUrl}#page=${preview.pageRef ?? 1}`}
                url={previewUrl}
                title={preview.documentTitle}
                initialPage={preview.pageRef ?? 1}
                frameClassName={styles.inspectorFrame}
                fill
              />
            ) : previewType === "image" && previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewUrl} alt={preview.documentTitle} className={styles.inspectorImage} />
            ) : (previewType === "audio" || previewType === "video") && previewPlayer ? (
              <div className={styles.inspectorMedia}>
                <SourcePlayer
                  source={previewPlayer}
                  startAt={preview.timestampRef ?? undefined}
                  title={preview.documentTitle}
                />
              </div>
            ) : previewType === "pptx" || previewType === "ppt" ? (
              <SlideViewer
                chunks={previewChunks}
                initialSlide={preview.pageRef ?? 1}
                title={preview.documentTitle}
                signedUrl={previewUrl}
              />
            ) : previewChunks.length > 0 || previewUrl ? (
              <DocumentReader
                chunks={previewChunks}
                initialPage={preview.pageRef ?? 1}
                title={preview.documentTitle}
                signedUrl={previewUrl}
              />
            ) : (
              <div className={styles.inspectorState}>This file can&apos;t be previewed here.</div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

/** Cycles through the loading lines while the answer hasn't started yet. */
function LoadingLine({ courseName }: { courseName: string }) {
  const [lines] = useState(() => {
    const [first, ...rest] = loadingLines(courseName);
    // Plain line first, then the jokes in a random order each time.
    return [first, ...rest.sort(() => Math.random() - 0.5)];
  });
  const [i, setI] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setI((n) => (n + 1) % lines.length), 1600);
    return () => window.clearInterval(id);
  }, [lines.length]);
  return (
    <span key={i} className={styles.loadingLine}>
      {lines[i]}…
    </span>
  );
}
