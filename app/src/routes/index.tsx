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

  useEffect(() => {
    setSpeechSupported(typeof window !== "undefined" && ("SpeechRecognition" in window || "webkitSpeechRecognition" in window));
    return () => {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      recognitionRef.current?.stop?.();
    };
  }, []);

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
            {mode === "sign" ? <div className="ss-gesture-picker"><div className="ss-picker-label">TRY A SAMPLE PHRASE <span>DEMO INPUT</span></div><div className="ss-phrase-chips">{samplePhrases.map((phrase) => <button key={phrase.sign} className={selectedPhrase?.sign === phrase.sign ? "ss-phrase-chip is-selected" : "ss-phrase-chip"} onClick={() => choosePhrase(phrase)}>{phrase.sign}</button>)}</div><p className="ss-model-note">The sample buttons demonstrate the translation flow. Automatic ISL recognition is not connected yet.</p></div> : <div className="ss-voice-box"><label htmlFor="ss-draft">Speak or type a message</label><textarea id="ss-draft" value={draft} onChange={(event) => { setDraft(event.target.value); setTranslation(event.target.value); }} placeholder="Type what you want to say..." rows={3} /><div className="ss-voice-actions"><button className="ss-button ss-button-soft" onClick={startListening} disabled={!speechSupported || listening}>{listening ? "Listening…" : "◎ Speak"}</button><button className="ss-button ss-button-primary" onClick={() => speak(draft)} disabled={!draft.trim()}>Play voice <span>↗</span></button></div>{!speechSupported && <small className="ss-model-note">Speech recognition is not supported in this browser. You can still type and play your message.</small>}</div>}
            <div className="ss-translation-bottom"><button className="ss-speak-button" onClick={() => speak(translation)} disabled={!translation.trim()}> <span>◖</span> Speak translation</button><span>Audio stays on this device</span></div>
          </div>
        </div>
        <div className="ss-truth-note"><span>i</span><p><b>Prototype note:</b> Live camera preview and browser speech tools work here. A trained Indian Sign Language (ISL) recognition model is still required for automatic sign-to-text translation. Sample phrases are manual demo inputs, not AI predictions.</p></div>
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
