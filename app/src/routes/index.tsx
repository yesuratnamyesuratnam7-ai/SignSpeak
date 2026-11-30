import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SignSpeak | Communication without barriers" },
      { name: "description", content: "A camera-first sign language communication studio with live camera preview, speech tools and guided phrase practice." },
    ],
    links: [{ rel: "canonical", href: "https://signspeak.higgsfield.app/" }],
  }),
  component: SignSpeakHome,
});

const samplePhrases = [
  { sign: "HELLO", text: "Hello! Nice to meet you." },
  { sign: "THANK YOU", text: "Thank you." },
  { sign: "HELP", text: "I need help, please." },
  { sign: "WATER", text: "Can I have some water?" },
  { sign: "YES", text: "Yes." },
  { sign: "NO", text: "No." },
];

/* ---------- Hand-shape recognition (teach-your-own-signs) ---------- */

const MP_VERSION = "0.10.14";
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MP_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const STORAGE_KEY = "signspeak-taught-signs-v1";
const SAMPLES_PER_SIGN = 40; // frames captured each time you record a sign
const K_NEIGHBOURS = 7; // how many closest examples vote
const MATCH_MAX_DISTANCE = 0.9; // lower = stricter matching, higher = more forgiving
const STABLE_FRAMES = 7; // out of the last 10 frames must agree before a word is added

// Word model trained in Colab on the INCLUDE ISL video dataset (Greetings). Files live in app/public.
const TF_URL = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js";
const WORD_MODEL_URL = "/signspeak-isl-model.json";
const WORD_IMG = 224;
const WORD_LABELS = ["ALRIGHT", "GOOD AFTERNOON", "GOOD EVENING", "GOOD MORNING", "GOOD NIGHT", "HELLO", "HOW ARE YOU", "PLEASED", "THANK YOU"]; // same order as metadata.json
const WORD_MIN_CONFIDENCE = 0.8; // the word model must be at least this sure before it counts

type Landmark = { x: number; y: number; z: number };
type Sample = { label: string; v: number[] };

let landmarkerPromise: Promise<any> | null = null;

function getHandLandmarker(): Promise<any> {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const mod: any = await import(/* @vite-ignore */ `${MP_BASE}/vision_bundle.mjs`);
      const fileset = await mod.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
      const make = (delegate: "GPU" | "CPU") =>
        mod.HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MP_MODEL, delegate },
          runningMode: "VIDEO",
          numHands: 2,
        });
      try {
        return await make("GPU");
      } catch {
        return await make("CPU");
      }
    })().catch((error) => {
      landmarkerPromise = null;
      throw error;
    });
  }
  return landmarkerPromise;
}

// Turns up to two hands into a fixed-size list of numbers that describes the hand shape,
// independent of where the hand is in the frame or how far it is from the camera.
function toVector(hands: Landmark[][]): number[] {
  const sorted = hands.slice(0, 2).sort((a, b) => a[0].x - b[0].x);
  const out: number[] = [];
  for (let i = 0; i < 2; i++) {
    const hand = sorted[i];
    if (!hand) {
      for (let k = 0; k < 43; k++) out.push(0);
      continue;
    }
    const wrist = hand[0];
    let scale = 0;
    for (const p of hand) scale = Math.max(scale, Math.hypot(p.x - wrist.x, p.y - wrist.y));
    if (!scale) scale = 1;
    out.push(1);
    for (const p of hand) out.push(Math.round(((p.x - wrist.x) / scale) * 1000) / 1000, Math.round(((p.y - wrist.y) / scale) * 1000) / 1000);
  }
  return out;
}

function distance(a: number[], b: number[]): number {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function classify(vec: number[], samples: Sample[]): string | null {
  if (!samples.length) return null;
  const nearest = samples
    .map((s) => ({ label: s.label, d: distance(vec, s.v) }))
    .sort((x, y) => x.d - y.d)
    .slice(0, K_NEIGHBOURS);
  const votes = new Map<string, { n: number; sum: number }>();
  for (const item of nearest) {
    const entry = votes.get(item.label) ?? { n: 0, sum: 0 };
    entry.n += 1;
    entry.sum += item.d;
    votes.set(item.label, entry);
  }
  let best: string | null = null;
  let bestN = 0;
  let bestAvg = Infinity;
  for (const [label, entry] of Array.from(votes.entries())) {
    const avg = entry.sum / entry.n;
    if (entry.n > bestN || (entry.n === bestN && avg < bestAvg)) {
      best = label;
      bestN = entry.n;
      bestAvg = avg;
    }
  }
  return best !== null && bestAvg <= MATCH_MAX_DISTANCE ? best : null;
}

// Ready-made signs: no recording needed. Works out which fingers are open or closed.
function fingerStates(h: Landmark[]) {
  const d = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y);
  const wrist = h[0];
  const open = (tip: number, pip: number) => d(h[tip], wrist) > d(h[pip], wrist) * 1.1;
  return {
    thumb: d(h[4], h[17]) > d(h[3], h[17]) * 1.1,
    thumbUp: h[4].y < wrist.y && h[4].y < h[3].y,
    index: open(8, 6),
    middle: open(12, 10),
    ring: open(16, 14),
    pinky: open(20, 18),
  };
}

function builtinGuess(hands: Landmark[][]): string | null {
  const states = hands.slice(0, 2).map(fingerStates);
  const isOpen = (f: ReturnType<typeof fingerStates>) => f.thumb && f.index && f.middle && f.ring && f.pinky;
  const isFist = (f: ReturnType<typeof fingerStates>) => !f.index && !f.middle && !f.ring && !f.pinky && !f.thumb;
  if (states.length === 2) {
    if ((isOpen(states[0]) && isFist(states[1])) || (isFist(states[0]) && isOpen(states[1]))) return "Help";
    return null;
  }
  const f = states[0];
  if (!f) return null;
  if (isOpen(f)) return "Hello";
  if (isFist(f)) return "Yes";
  if (f.thumb && f.thumbUp && !f.index && !f.middle && !f.ring && !f.pinky) return "Good";
  if (f.index && !f.middle && !f.ring && !f.pinky) return "No";
  if (f.index && f.middle && !f.ring && !f.pinky) return "Peace";
  return null;
}

function loadSamples(): Sample[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((s) => s && typeof s.label === "string" && Array.isArray(s.v)) : [];
  } catch {
    return [];
  }
}

function saveSamples(samples: Sample[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(samples));
  } catch {
    /* storage unavailable: signs just won't persist */
  }
}

function summarise(samples: Sample[]): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const s of samples) counts.set(s.label, (counts.get(s.label) ?? 0) + 1);
  return Array.from(counts, ([label, count]) => ({ label, count }));
}

let tfPromise: Promise<any> | null = null;

function loadTf(): Promise<any> {
  if (!tfPromise) {
    tfPromise = new Promise((resolve, reject) => {
      if ((window as any).tf) return resolve((window as any).tf);
      const script = document.createElement("script");
      script.src = TF_URL;
      script.onload = () => resolve((window as any).tf);
      script.onerror = () => {
        tfPromise = null;
        reject(new Error("Could not load TensorFlow.js"));
      };
      document.head.appendChild(script);
    });
  }
  return tfPromise;
}

// The model was trained on whole frames squashed to 224x224, so we do the same here (no cropping).
function predictWord(ctx: { tf: any; model: any }, video: HTMLVideoElement): { label: string; p: number } | null {
  const { tf, model } = ctx;
  const probs: ArrayLike<number> = tf.tidy(() => {
    const img = tf.image.resizeBilinear(tf.browser.fromPixels(video).toFloat(), [WORD_IMG, WORD_IMG]).expandDims(0);
    return (model.predict(img) as any).dataSync();
  });
  let best = 0;
  for (let i = 1; i < probs.length; i++) if (probs[i] > probs[best]) best = i;
  const label = WORD_LABELS[best];
  return label ? { label, p: probs[best] } : null;
}

function SignSpeakHome() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<any>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [mode, setMode] = useState<"sign" | "voice">("sign");
  const [selectedPhrase, setSelectedPhrase] = useState<(typeof samplePhrases)[number] | null>(null);
  const [translation, setTranslation] = useState("");
  const [draft, setDraft] = useState("");
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [activeTab, setActiveTab] = useState("studio");

  const samplesRef = useRef<Sample[]>([]);
  const recordingRef = useRef<{ label: string; count: number } | null>(null);
  const historyRef = useRef<string[]>([]);
  const lastCommittedRef = useRef<string | null>(null);
  const handsVisibleRef = useRef(false);
  const liveGuessRef = useRef("");
  const [taught, setTaught] = useState<{ label: string; count: number }[]>([]);
  const [newSign, setNewSign] = useState("");
  const [recordProgress, setRecordProgress] = useState<number | null>(null);
  const [trackerStatus, setTrackerStatus] = useState<"off" | "loading" | "ready" | "error">("off");
  const [handsVisible, setHandsVisible] = useState(false);
  const [liveGuess, setLiveGuess] = useState("");
  const wordModelRef = useRef<{ tf: any; model: any } | null>(null);
  const wordOnRef = useRef(false);
  const wordGuessRef = useRef<{ label: string; p: number } | null>(null);
  const wordShownRef = useRef("");
  const frameCountRef = useRef(0);
  const [wordModel, setWordModel] = useState<"off" | "loading" | "ready" | "error">("off");
  const [wordShown, setWordShown] = useState("");

  useEffect(() => {
    setSpeechSupported(typeof window !== "undefined" && ("SpeechRecognition" in window || "webkitSpeechRecognition" in window));
    samplesRef.current = loadSamples();
    setTaught(summarise(samplesRef.current));
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      recognitionRef.current?.stop?.();
    };
  }, []);

  const tracking = cameraOn && mode === "sign";

  useEffect(() => {
    if (!tracking) {
      cancelRecording();
      setTrackerStatus("off");
      return;
    }
    let cancelled = false;
    let frame = 0;
    setTrackerStatus("loading");
    getHandLandmarker()
      .then((landmarker) => {
        if (cancelled) return;
        setTrackerStatus("ready");
        let lastTime = -1;
        const tick = () => {
          if (cancelled) return;
          const video = videoRef.current;
          if (video && video.readyState >= 2 && video.currentTime !== lastTime) {
            lastTime = video.currentTime;
            frameCountRef.current += 1;
            if (wordOnRef.current && wordModelRef.current && frameCountRef.current % 4 === 0) updateWord(video);
            try {
              const result = landmarker.detectForVideo(video, performance.now());
              handleFrame((result?.landmarks ?? []) as Landmark[][]);
            } catch {
              /* skip a bad frame */
            }
          }
          frame = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch(() => {
        if (!cancelled) setTrackerStatus("error");
      });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [tracking]);

  function handleFrame(hands: Landmark[][]) {
    const visible = hands.length > 0;
    if (visible !== handsVisibleRef.current) {
      handsVisibleRef.current = visible;
      setHandsVisible(visible);
    }
    const vec = visible ? toVector(hands) : null;

    const recording = recordingRef.current;
    if (recording) {
      if (vec) {
        samplesRef.current.push({ label: recording.label, v: vec });
        recording.count += 1;
        setRecordProgress(recording.count);
        if (recording.count >= SAMPLES_PER_SIGN) {
          recordingRef.current = null;
          saveSamples(samplesRef.current);
          setTaught(summarise(samplesRef.current));
          setRecordProgress(null);
          setNewSign("");
        }
      }
      return;
    }

    const history = historyRef.current;
    if (!vec) {
      history.length = 0;
      lastCommittedRef.current = null;
      if (liveGuessRef.current) {
        liveGuessRef.current = "";
        setLiveGuess("");
      }
      return;
    }
    const wordGuess = wordOnRef.current ? wordGuessRef.current : null;
    const wordLabel = wordGuess && wordGuess.p >= WORD_MIN_CONFIDENCE ? wordGuess.label : null;
    const guess = classify(vec, samplesRef.current) ?? wordLabel ?? builtinGuess(hands) ?? "";
    history.push(guess);
    if (history.length > 10) history.shift();
    if (guess !== liveGuessRef.current) {
      liveGuessRef.current = guess;
      setLiveGuess(guess);
    }
    const tally = new Map<string, number>();
    for (const item of history) if (item) tally.set(item, (tally.get(item) ?? 0) + 1);
    for (const [label, count] of Array.from(tally.entries())) {
      if (count >= STABLE_FRAMES && label !== lastCommittedRef.current) {
        lastCommittedRef.current = label;
        setSelectedPhrase(null);
        setTranslation((previous) => (previous ? `${previous} ${label}` : label));
      }
    }
  }

  function updateWord(video: HTMLVideoElement) {
    try {
      const result = wordModelRef.current ? predictWord(wordModelRef.current, video) : null;
      wordGuessRef.current = result;
      const shown = result ? `${result.label} ${Math.round(result.p * 10) * 10}%` : "";
      if (shown !== wordShownRef.current) {
        wordShownRef.current = shown;
        setWordShown(shown);
      }
    } catch {
      wordGuessRef.current = null;
    }
  }

  async function toggleWordModel() {
    if (wordModel === "loading") return;
    if (wordModel === "ready") {
      wordOnRef.current = false;
      wordGuessRef.current = null;
      setWordShown("");
      setWordModel("off");
      return;
    }
    if (wordModelRef.current) {
      wordOnRef.current = true;
      setWordModel("ready");
      return;
    }
    setWordModel("loading");
    try {
      const tf = await loadTf();
      const model = await tf.loadGraphModel(WORD_MODEL_URL);
      tf.tidy(() => model.predict(tf.zeros([1, WORD_IMG, WORD_IMG, 3])));
      wordModelRef.current = { tf, model };
      wordOnRef.current = true;
      setWordModel("ready");
    } catch {
      wordOnRef.current = false;
      setWordModel("error");
    }
  }

  function startRecording() {
    const label = newSign.trim();
    if (!label || trackerStatus !== "ready") return;
    recordingRef.current = { label, count: 0 };
    historyRef.current.length = 0;
    setRecordProgress(0);
  }

  function cancelRecording() {
    const recording = recordingRef.current;
    if (recording) {
      samplesRef.current = samplesRef.current.slice(0, samplesRef.current.length - recording.count);
    }
    recordingRef.current = null;
    setRecordProgress(null);
  }

  function forgetSign(label: string) {
    samplesRef.current = samplesRef.current.filter((s) => s.label !== label);
    saveSamples(samplesRef.current);
    setTaught(summarise(samplesRef.current));
  }

  function clearMessage() {
    setTranslation("");
    setDraft("");
    setSelectedPhrase(null);
    lastCommittedRef.current = null;
  }

  async function startCamera() {
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access is not available in this browser. Try Chrome on a secure connection.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraOn(true);
    } catch (error) {
      setCameraError(error instanceof Error && error.name === "NotAllowedError" ? "Camera permission was blocked. Allow camera access in your browser settings and try again." : "We could not start your camera. Check that it is connected and not being used by another app.");
    }
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
  }

  function speak(text: string) {
    if (!text.trim() || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-IN";
    utterance.rate = 0.92;
    window.speechSynthesis.speak(utterance);
  }

  function choosePhrase(phrase: (typeof samplePhrases)[number]) {
    setSelectedPhrase(phrase);
    setTranslation(phrase.text);
    setDraft(phrase.text);
  }

  function startListening() {
    const SpeechRecognitionCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) return;
    const recognition = new SpeechRecognitionCtor();
    recognition.lang = "en-IN";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onresult = (event: any) => {
      const text = Array.from(event.results).map((result: any) => result[0].transcript).join("");
      setDraft(text);
      setTranslation(text);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  const tabs = [
    { id: "studio", label: "Live studio" },
    { id: "phrases", label: "Phrase guide" },
    { id: "about", label: "How it works" },
  ];

  return (
    <main className="ss-shell">
      <header className="ss-nav">
        <a className="ss-brand" href="#top" aria-label="SignSpeak home">
          <span className="ss-mark" aria-hidden="true"><span /><span /><span /></span>
          <span>sign<span className="ss-brand-accent">speak</span></span>
        </a>
        <nav className="ss-nav-links" aria-label="Main navigation">
          {tabs.map((tab) => <button key={tab.id} className={activeTab === tab.id ? "ss-nav-link is-active" : "ss-nav-link"} onClick={() => { setActiveTab(tab.id); document.getElementById(tab.id)?.scrollIntoView({ behavior: "smooth" }); }}>{tab.label}</button>)}
        </nav>
        <a className="ss-nav-cta" href="#studio">Open studio <span aria-hidden="true">↗</span></a>
      </header>

      <section className="ss-studio-section" id="studio">
        <div className="ss-section-heading">
          <div><div className="ss-eyebrow">THE SIGN SPEAK STUDIO</div><h2>A conversation starts here.</h2></div>
          <p>Bring your hands into the frame, or use your voice. The studio keeps the next step simple.</p>
        </div>
        <div className="ss-studio-grid">
          <div className="ss-camera-panel">
            <div className="ss-panel-top"><div className="ss-panel-title"><span className={cameraOn ? "ss-live-dot is-live" : "ss-live-dot"} /> CAMERA PREVIEW</div><span className="ss-panel-meta">LOCAL SESSION</span></div>
            <div className="ss-camera-stage">
              <video ref={videoRef} className={cameraOn ? "ss-camera-video is-visible" : "ss-camera-video"} autoPlay muted playsInline />
              {!cameraOn && <div className="ss-camera-placeholder"><div className="ss-camera-glyph"><span /><span /><span /></div><b>Your camera space</b><p>Keep both hands visible and use soft, even light.</p><button className="ss-button ss-button-primary" onClick={startCamera}>Enable camera <span>↗</span></button></div>}
              {cameraOn && <div className="ss-camera-overlay"><span className="ss-corner ss-corner-tl" /><span className="ss-corner ss-corner-tr" /><span className="ss-corner ss-corner-bl" /><span className="ss-corner ss-corner-br" /><span className="ss-frame-label">LIVE PREVIEW</span></div>}
            </div>
            <div className="ss-camera-footer"><span>{cameraOn ? "Camera is active in this browser" : "Camera is off"}</span>{cameraOn ? <button className="ss-quiet-button" onClick={stopCamera}>Stop camera</button> : <span className="ss-secure-label">⌁ Private by default</span>}</div>
            {cameraError && <p className="ss-inline-error" role="alert">{cameraError}</p>}
          </div>

          <div className="ss-translation-panel">
            <div className="ss-panel-top"><div className="ss-panel-title">TRANSLATION DESK</div><span className="ss-panel-meta">ENGLISH · IN</span></div>
            <div className="ss-mode-switch" role="tablist" aria-label="Translation direction">
              <button role="tab" aria-selected={mode === "sign"} className={mode === "sign" ? "is-selected" : ""} onClick={() => setMode("sign")}>Sign to text</button>
              <button role="tab" aria-selected={mode === "voice"} className={mode === "voice" ? "is-selected" : ""} onClick={() => setMode("voice")}>Voice to text</button>
            </div>
            <div className="ss-translation-output">
              <span className="ss-output-label">{translation ? "CURRENT MESSAGE" : "YOUR MESSAGE WILL APPEAR HERE"}</span>
              <p>{translation || "Your words will find their way here."}</p>
              <span className="ss-output-foot">{selectedPhrase ? "Sample phrase selected" : "Waiting for input"}</span>
            </div>
            {mode === "sign" ? <div className="ss-gesture-picker">
              <div className="ss-picker-label">TEACH &amp; RECOGNISE SIGNS <span>{trackerStatus === "ready" ? (handsVisible ? "HAND SEEN" : "SHOW A HAND") : trackerStatus === "loading" ? "LOADING…" : trackerStatus === "error" ? "UNAVAILABLE" : "CAMERA OFF"}</span></div>
              {!cameraOn && <p className="ss-model-note">Turn on the camera first. Then teach SignSpeak a sign and it will recognise it.</p>}
              {trackerStatus === "error" && <p className="ss-inline-error" role="alert">Hand tracking could not load. Check your internet connection and reload the page.</p>}
              {cameraOn && trackerStatus !== "error" && <>
                <label htmlFor="ss-new-sign" className="ss-model-note">1. Type what the sign means. 2. Tap Record and hold the sign in view. Move your hand slightly while it records.</label>
                <input id="ss-new-sign" value={newSign} onChange={(event) => setNewSign(event.target.value)} placeholder="e.g. Hello" disabled={recordProgress !== null} style={{ width: "100%", marginTop: 8, padding: "11px 12px", borderRadius: 10, border: "1px solid currentColor", background: "transparent", color: "inherit", font: "inherit", fontSize: 13 }} />
                <div className="ss-voice-actions">
                  {recordProgress === null
                    ? <button className="ss-button ss-button-primary" onClick={startRecording} disabled={!newSign.trim() || trackerStatus !== "ready"}>● Record sign</button>
                    : <button className="ss-button ss-button-soft" onClick={cancelRecording}>Cancel ({recordProgress}/{SAMPLES_PER_SIGN})</button>}
                </div>
                {recordProgress !== null && <p className="ss-model-note" role="status">Recording… keep your hand in view{recordProgress === 0 ? " (waiting for a hand)" : ""}.</p>}
                {liveGuess && recordProgress === null && <p className="ss-model-note" role="status">Seeing: <b>{liveGuess}</b></p>}
              </>}
              {taught.length > 0 && <div className="ss-phrase-chips" aria-label="Signs you have taught">{taught.map((item) => <span key={item.label} className="ss-phrase-chip">{item.label} <button className="ss-quiet-button" onClick={() => forgetSign(item.label)} aria-label={`Forget ${item.label}`}>✕</button></span>)}</div>}
              {translation && <div className="ss-voice-actions"><button className="ss-button ss-button-soft" onClick={clearMessage}>Clear message</button></div>}
              <div className="ss-picker-label" style={{ marginTop: 18 }}>DEMO PHRASES <span>MANUAL</span></div>
              <div className="ss-phrase-chips">{samplePhrases.map((phrase) => <button key={phrase.sign} className={selectedPhrase?.sign === phrase.sign ? "ss-phrase-chip is-selected" : "ss-phrase-chip"} onClick={() => choosePhrase(phrase)}>{phrase.sign}</button>)}</div>
              {cameraOn && <div className="ss-voice-actions"><button className="ss-button ss-button-soft" onClick={toggleWordModel} disabled={wordModel === "loading"}>{wordModel === "ready" ? "Turn off word model" : wordModel === "loading" ? "Loading word model…" : "Try word model (experimental)"}</button></div>}
              {wordModel === "error" && <p className="ss-inline-error" role="alert">The word model could not load. Check that the model files were uploaded to the site, and your internet connection.</p>}
              {wordModel === "ready" && <p className="ss-model-note" role="status">Word model sees: <b>{wordShown || "…"}</b> (it counts only above {Math.round(WORD_MIN_CONFIDENCE * 100)}% and while a hand is visible). It knows: {WORD_LABELS.join(", ")}. It is weak and often wrong.</p>}
              <p className="ss-model-note">Ready-made hand shapes: open palm = Hello, fist = Yes, thumbs up = Good, one finger up = No, V sign = Peace, open palm + fist (two hands) = Help. Signs you teach take priority. These are simple still shapes, not a trained ISL model, and the demo phrase buttons are manual.</p>
            </div> : <div className="ss-voice-box"><label htmlFor="ss-draft">Speak or type a message</label><textarea id="ss-draft" value={draft} onChange={(event) => { setDraft(event.target.value); setTranslation(event.target.value); }} placeholder="Type what you want to say..." rows={3} /><div className="ss-voice-actions"><button className="ss-button ss-button-soft" onClick={startListening} disabled={!speechSupported || listening}>{listening ? "Listening…" : "◎ Speak"}</button><button className="ss-button ss-button-primary" onClick={() => speak(draft)} disabled={!draft.trim()}>Play voice <span>↗</span></button></div>{!speechSupported && <small className="ss-model-note">Speech recognition is not supported in this browser. You can still type and play your message.</small>}</div>}
            <div className="ss-translation-bottom"><button className="ss-speak-button" onClick={() => speak(translation)} disabled={!translation.trim()}> <span>◖</span> Speak translation</button><span>Audio stays on this device</span></div>
          </div>
        </div>
        <div className="ss-truth-note"><span>i</span><p><b>Prototype note:</b> Sign-to-text uses a few ready-made hand shapes plus signs you teach it on this device. It handles still hand shapes only, not movement, and it is not a trained Indian Sign Language (ISL) model. Taught signs are saved in this browser and never uploaded. Demo phrase buttons are manual inputs, not predictions.</p></div>
      </section>


      <section className="ss-hero" id="top">
        <div className="ss-hero-copy">
          <div className="ss-eyebrow"><span className="ss-eyebrow-dot" /> A more human way to connect</div>
          <h1>Let every sign<br /><em>be understood.</em></h1>
          <p>SignSpeak brings hands, words and voices into one calm space for clearer everyday conversations.</p>
          <div className="ss-hero-actions">
            <a className="ss-button ss-button-primary" href="#studio">Enter the studio <span>↗</span></a>
            <a className="ss-text-link" href="#how">See how it works <span>↓</span></a>
          </div>
          <div className="ss-hero-note"><span className="ss-note-icon">◎</span> Camera-first. No account needed to try the prototype.</div>
        </div>
        <div className="ss-hero-art" aria-label="Illustration of hands communicating">
          <div className="ss-art-orbit ss-orbit-one" /><div className="ss-art-orbit ss-orbit-two" />
          <div className="ss-art-card ss-art-card-top"><span className="ss-art-dot" /> HANDS IN FRAME <b>01</b></div>
          <div className="ss-hand-illustration"><div className="ss-palm" /><i className="ss-finger f-one" /><i className="ss-finger f-two" /><i className="ss-finger f-three" /><i className="ss-finger f-four" /><i className="ss-thumb" /></div>
          <div className="ss-art-card ss-art-card-bottom"><span className="ss-wave">〰</span><div><b>Meaning, in motion</b><small>One gesture at a time</small></div></div>
          <div className="ss-art-spark ss-spark-one">✳</div><div className="ss-art-spark ss-spark-two">✳</div>
        </div>
      </section>

      <section className="ss-phrase-section" id="phrases">
        <div className="ss-phrase-intro"><div className="ss-eyebrow">A LITTLE PRACTICE GOES A LONG WAY</div><h2>Start with the words<br />we use every day.</h2><p>Explore common conversation starters. The sign descriptions and demonstrations should be validated with fluent ISL signers before public learning use.</p><a href="#studio" className="ss-text-link">Try a phrase in the studio <span>↗</span></a></div>
        <div className="ss-phrase-list">{samplePhrases.slice(0, 4).map((phrase, index) => <button className="ss-phrase-row" key={phrase.sign} onClick={() => { choosePhrase(phrase); document.getElementById("studio")?.scrollIntoView({ behavior: "smooth" }); }}><span className="ss-phrase-index">0{index + 1}</span><span className="ss-phrase-word">{phrase.sign}</span><span className="ss-phrase-meaning">{phrase.text}</span><span className="ss-phrase-arrow">↗</span></button>)}</div>
      </section>

      <section className="ss-how-section" id="how">
        <div className="ss-how-heading"><div className="ss-eyebrow">A CLEARER WAY TO CONNECT</div><h2>Less setup. More understanding.</h2></div>
        <div className="ss-how-steps"><article><span>01</span><div className="ss-step-icon">◉</div><h3>Bring your hands</h3><p>Open the camera and position your hands comfortably in the frame.</p></article><article><span>02</span><div className="ss-step-icon">⌁</div><h3>Shape the message</h3><p>Use a sample phrase or type and speak a message to explore the conversation flow.</p></article><article><span>03</span><div className="ss-step-icon">↗</div><h3>Share the meaning</h3><p>Listen to the spoken output and keep the exchange moving naturally.</p></article></div>
      </section>

      <section className="ss-privacy-section" id="about"><div className="ss-privacy-mark">◎</div><div><div className="ss-eyebrow">YOUR SPACE, YOUR CONTROL</div><h2>Your camera stays<br />in your browser.</h2><p>SignSpeak requests camera access only when you choose to start it. The current prototype does not upload camera video or store recordings. Stop the camera any time.</p></div><a href="#studio" className="ss-button ss-button-light">Try the studio <span>↗</span></a></section>

      <footer className="ss-footer"><a className="ss-brand" href="#top"><span className="ss-mark" aria-hidden="true"><span /><span /><span /></span><span>sign<span className="ss-brand-accent">speak</span></span></a><p>Communication is a human right. Keep making space for every voice.</p><span>© 2026 SignSpeak · Prototype</span></footer>
    </main>
  );
}
