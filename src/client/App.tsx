import { useEffect, useRef, useState } from "react";

interface Ball {
  seq: number;
  over?: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  wicket: boolean;
  extraType: string | null;
  commentary: string | null;
}

interface MatchState {
  match: {
    id: string;
    name: string;
    teamA: string;
    teamB: string;
    format: string;
    status: string;
    cycle: number;
    currentInnings: number;
  };
  score: { runs: number; wickets: number; overs: string; runRate: number };
}

interface User {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options?.headers ?? {})
    }
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error ?? "Request failed");
  }
  return body as T;
}

export function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [match, setMatch] = useState<MatchState | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [leaderboard, setLeaderboard] = useState<Array<{rank:number;name:string;points:number}>>([]);
  const [chat, setChat] = useState<Array<{id:string;text:string;user:{name:string}}>>([]);
  const [answer, setAnswer] = useState("");
  const [status, setStatus] = useState("Connecting");
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [chatText, setChatText] = useState("");
  const [question, setQuestion] = useState("");
  const [predictionBucket, setPredictionBucket] = useState("6-10");
  const lastSeq = useRef(0);
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectAttempt = useRef(0);

  async function loadMatch() {
    try {
      setError("");
      const nextMatch = await api<MatchState>("/api/matches/demo");
      setMatch(nextMatch);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load match");
    }
  }

  async function loadLeaderboard() {
    try {
      const result = await api<{leaderboard:Array<{rank:number;name:string;points:number}>}>(
        "/api/matches/demo/leaderboard"
      );
      setLeaderboard(result.leaderboard);
    } catch {
      setError("Could not load leaderboard");
    }
  }

  useEffect(() => {
    void loadMatch();
    void loadLeaderboard();

    let stopped = false;
    const connect = () => {
      if (stopped) return;
      setStatus("Reconnecting");
      const socket = new WebSocket(
        `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws?matchId=demo&since=${lastSeq.current}`
      );
      socketRef.current = socket;

      socket.onopen = () => {
        setStatus("Live");
        reconnectAttempt.current = 0;
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === "ball") {
            if (message.seq <= lastSeq.current) return;
            if (message.seq > lastSeq.current + 1) {
              setStatus("Reconnecting");
              void api<{balls:Ball[]}>(
                `/api/matches/demo/balls?since=${lastSeq.current}`
              ).then((result) => {
                setBalls((current) => {
                  const known = new Set(current.map((ball) => ball.seq));
                  return [...current, ...result.balls.filter((ball) => !known.has(ball.seq))]
                    .sort((a, b) => a.seq - b.seq);
                });
                for (const ball of result.balls) {
                  lastSeq.current = Math.max(lastSeq.current, ball.seq);
                }
                setStatus("Live");
              }).catch(() => setStatus("Reconnecting"));
              return;
            }
            lastSeq.current = message.seq;
            setBalls((current) => {
              if (current.some((ball) => ball.seq === message.seq)) return current;
              return [...current, message].slice(-120);
            });
            void loadMatch();
          }
          if (message.type === "commentary") {
            setBalls((current) => current.map((ball) =>
              ball.seq === message.seq
                ? { ...ball, commentary: message.commentary }
                : ball
            ));
          }
          if (message.type === "chat") {
            setChat((current) => [...current.slice(-99), message]);
          }
          if (message.type === "leaderboard") {
            setLeaderboard(message.leaderboard);
          }
        } catch {
          setStatus("Reconnecting");
        }
      };
      socket.onclose = () => {
        const delay = Math.min(10_000, 500 * 2 ** reconnectAttempt.current);
        reconnectAttempt.current += 1;
        setStatus("Reconnecting");
        setTimeout(connect, delay + Math.random() * 500);
      };
    };
    connect();
    return () => {
      stopped = true;
      socketRef.current?.close();
    };
  }, []);

  async function authenticate(endpoint: "signup" | "login") {
    try {
      setError("");
      const body = endpoint === "signup"
        ? { email, password, name }
        : { email, password };
      const result = await api<{token:string;user:User}>(
        `/api/auth/${endpoint}`,
        {
          method: "POST",
          body: JSON.stringify(body),
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        }
      );
      setToken(result.token);
      setUser(result.user);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Authentication failed");
    }
  }

  async function postPrediction() {
    if (!token || !match) return;
    try {
      await api(`/api/matches/demo/predictions`, {
        method: "POST",
        body: JSON.stringify({
          innings: match.match.currentInnings,
          over: balls.length === 0
            ? 1
            : Math.max(...balls.map((ball) => {
                const typed = ball as Ball & {over?:number};
                return typed.over ?? 1;
              })) + 1,
          bucket: predictionBucket
        }),
        headers: { Authorization: `Bearer ${token}` }
      });
      await loadLeaderboard();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Prediction failed");
    }
  }

  async function sendChat() {
    if (!token) return;
    try {
      await api("/api/matches/demo/chat", {
        method: "POST",
        body: JSON.stringify({ text: chatText }),
        headers: { Authorization: `Bearer ${token}` }
      });
      setChatText("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Chat failed");
    }
  }

  async function askQuestion() {
    if (!token) return;
    try {
      const result = await api<{answer:string}>("/api/matches/demo/ask", {
        method: "POST",
        body: JSON.stringify({ question }),
        headers: { Authorization: `Bearer ${token}` }
      });
      setAnswer(result.answer);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Question failed");
    }
  }

  function startVoiceInput() {
    const SpeechRecognitionConstructor =
      (window as typeof window & {
        webkitSpeechRecognition?: new () => {
          lang: string;
          onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void);
          start(): void;
        };
      }).webkitSpeechRecognition;
    if (!SpeechRecognitionConstructor) {
      setError("Voice input is not supported by this browser.");
      return;
    }
    const recognition = new SpeechRecognitionConstructor();
    recognition.lang = "en-IN";
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript;
      if (transcript) setQuestion(transcript);
    };
    recognition.start();
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 p-4">
        <div className="mx-auto max-w-5xl">
          <h1 className="text-xl font-bold">Krikbuzz Live</h1>
          <p className="text-sm text-slate-300" aria-live="polite">
            {match ? `${match.match.teamA} vs ${match.match.teamB}` : "Loading match"}
          </p>
          <p className="text-sm text-amber-300">{status}</p>
        </div>
      </header>

      {error && (
        <div role="alert" className="mx-auto mt-4 max-w-5xl rounded border border-red-700 p-3 text-red-200">
          {error}
          <button className="ml-3 underline" onClick={() => void loadMatch()}>
            Retry
          </button>
        </div>
      )}

      <div className="mx-auto grid max-w-5xl gap-4 p-4 md:grid-cols-2">
        <section className="rounded border border-slate-800 p-4" aria-labelledby="score-heading">
          <h2 id="score-heading" className="font-semibold">Scoreboard</h2>
          {match ? (
            <p className="text-3xl font-bold" aria-live="polite">
              {match.score.runs}/{match.score.wickets}
              <span className="ml-2 text-lg text-slate-300">{match.score.overs} overs</span>
            </p>
          ) : <p>Loading score…</p>}
          {match && <p>Run rate: {match.score.runRate.toFixed(2)}</p>}
        </section>

        <section className="rounded border border-slate-800 p-4" aria-labelledby="auth-heading">
          <h2 id="auth-heading" className="font-semibold">Account</h2>
          {user ? <p>Signed in as {user.name}</p> : (
            <div className="grid gap-2">
              <label>Email<input className="block w-full text-slate-950" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
              <label>Password<input type="password" className="block w-full text-slate-950" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
              <label>Name<input className="block w-full text-slate-950" value={name} onChange={(event) => setName(event.target.value)} /></label>
              <button className="rounded bg-emerald-700 p-2" onClick={() => void authenticate("login")}>Log in</button>
              <button className="rounded bg-sky-700 p-2" onClick={() => void authenticate("signup")}>Sign up</button>
            </div>
          )}
        </section>

        <section className="rounded border border-slate-800 p-4" aria-labelledby="balls-heading">
          <h2 id="balls-heading" className="font-semibold">Ball feed</h2>
          {balls.length === 0 ? <p>No deliveries yet.</p> : (
            <ol className="max-h-72 space-y-2 overflow-auto">
              {balls.slice().reverse().map((ball) => (
                <li key={ball.seq} className="border-b border-slate-800 pb-2">
                  <strong>#{ball.seq}</strong> {ball.striker}: {ball.runsBat} bat + {ball.extras} extras
                  {ball.wicket ? " — Wicket" : ""}
                  {ball.commentary ? <div className="text-slate-300">{ball.commentary}</div> : null}
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="rounded border border-slate-800 p-4" aria-labelledby="predict-heading">
          <h2 id="predict-heading" className="font-semibold">Prediction</h2>
          <label className="block">Runs bucket
            <select className="ml-2 text-slate-950" value={predictionBucket} onChange={(event) => setPredictionBucket(event.target.value)}>
              <option>0-5</option><option>6-10</option><option>11+</option>
            </select>
          </label>
          <button className="mt-2 rounded bg-violet-700 p-2" disabled={!token} onClick={() => void postPrediction()}>
            Predict next over
          </button>
        </section>

        <section className="rounded border border-slate-800 p-4" aria-labelledby="leaderboard-heading">
          <h2 id="leaderboard-heading" className="font-semibold">Leaderboard</h2>
          {leaderboard.length === 0 ? <p>No points yet.</p> : (
            <ol>{leaderboard.map((row) => <li key={`${row.rank}-${row.name}`}>{row.rank}. {row.name} — {row.points}</li>)}</ol>
          )}
        </section>

        <section className="rounded border border-slate-800 p-4" aria-labelledby="chat-heading">
          <h2 id="chat-heading" className="font-semibold">Chat</h2>
          <div className="max-h-40 overflow-auto">
            {chat.length === 0 ? <p>No chat yet.</p> : chat.map((message) => (
              <p key={message.id}><strong>{message.user.name}:</strong> {message.text}</p>
            ))}
          </div>
          <label className="mt-2 block">Message
            <input className="block w-full text-slate-950" value={chatText} onChange={(event) => setChatText(event.target.value)} />
          </label>
          <button className="mt-2 rounded bg-cyan-700 p-2" disabled={!token} onClick={() => void sendChat()}>Send</button>
        </section>

        <section className="rounded border border-slate-800 p-4 md:col-span-2" aria-labelledby="ask-heading">
          <h2 id="ask-heading" className="font-semibold">Ask the match</h2>
          <label className="block">Question
            <input className="block w-full text-slate-950" value={question} onChange={(event) => setQuestion(event.target.value)} />
          </label>
          <button className="mt-2 rounded bg-amber-700 p-2" disabled={!token} onClick={() => void askQuestion()}>Ask</button>
          <button className="mt-2 ml-2 rounded border border-slate-600 p-2" type="button" onClick={startVoiceInput}>Voice input</button>
          {answer && <p className="mt-3" aria-live="polite">{answer}</p>}
        </section>
      </div>
    </main>
  );
}
