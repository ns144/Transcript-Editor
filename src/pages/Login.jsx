import { useState } from "react";
import { Navigate } from "react-router-dom";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
} from "firebase/auth";
import { auth } from "../firebase";
import { useAuth } from "../auth";

const MESSAGES = {
  "auth/invalid-credential": "Wrong email or password.",
  "auth/email-already-in-use": "An account with this email already exists.",
  "auth/weak-password": "Password must be at least 6 characters.",
  "auth/invalid-email": "Please enter a valid email address.",
};

export default function Login() {
  const { user } = useAuth();
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  if (user) return <Navigate to="/" replace />;

  const run = async (fn) => {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(MESSAGES[e.code] || e.message);
    }
  };
  const submit = (e) => {
    e.preventDefault();
    run(() =>
      mode === "signin"
        ? signInWithEmailAndPassword(auth, email, password)
        : createUserWithEmailAndPassword(auth, email, password)
    );
  };

  return (
    <div className="center">
      <form className="card login" onSubmit={submit}>
        <h1>Transcript Editor</h1>
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {error && <p className="error">{error}</p>}
        <button className="primary">{mode === "signin" ? "Sign in" : "Create account"}</button>
        <button type="button" onClick={() => run(() => signInWithPopup(auth, new GoogleAuthProvider()))}>
          Continue with Google
        </button>
        <button type="button" className="link" onClick={() => setMode(mode === "signin" ? "signup" : "signin")}>
          {mode === "signin" ? "No account? Sign up" : "Have an account? Sign in"}
        </button>
      </form>
    </div>
  );
}
