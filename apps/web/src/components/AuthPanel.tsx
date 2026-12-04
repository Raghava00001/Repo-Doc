import { useState, type FormEvent } from "react";
import { Lock } from "lucide-react";
import { login, register, type AuthResponse } from "../lib/api";

interface AuthPanelProps {
  auth: AuthResponse | null;
  onSignedIn: (auth: AuthResponse) => void;
  onSignOut: () => void;
  onError: (message: string | null) => void;
}

export function AuthPanel({ auth, onSignedIn, onSignOut, onError }: AuthPanelProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "register">("register");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    onError(null);
    try {
      const response = mode === "register" ? await register(email, password) : await login(email, password);
      setPassword("");
      onSignedIn(response);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="auth-panel" aria-label="Authentication">
      <div>
        <span className="eyebrow">Workspace access</span>
        <strong>{auth ? auth.user.email : "Sign in to index repositories"}</strong>
      </div>
      {!auth ? (
        <form className="auth-controls" onSubmit={handleSubmit}>
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-label="Email"
            type="email"
            placeholder="you@example.com"
            autoComplete="email"
            required
          />
          <input
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-label="Password"
            type="password"
            placeholder={mode === "register" ? "Password (8+ characters)" : "Password"}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            minLength={8}
            required
          />
          <select value={mode} onChange={(event) => setMode(event.target.value as "login" | "register")} aria-label="Authentication mode">
            <option value="register">Register</option>
            <option value="login">Login</option>
          </select>
          <button type="submit" disabled={busy}>
            <Lock aria-hidden="true" />
            Continue
          </button>
        </form>
      ) : (
        <button className="secondary-command" onClick={onSignOut}>
          Sign out
        </button>
      )}
    </section>
  );
}
