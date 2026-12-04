import { useState, type FormEvent } from "react";
import { KeyRound, Lock } from "lucide-react";
import { login, register, removeGithubToken, saveGithubToken, type User } from "../lib/api";

interface AuthPanelProps {
  user: User | null;
  /** True until the initial session check finishes, to avoid flashing the sign-in form. */
  checking: boolean;
  onUserChange: (user: User) => void;
  onSignOut: () => void;
  onError: (message: string | null) => void;
  onNotice: (message: string) => void;
}

export function AuthPanel({ user, checking, onUserChange, onSignOut, onError, onNotice }: AuthPanelProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"login" | "register">("register");
  const [githubToken, setGithubToken] = useState("");
  const [showTokenForm, setShowTokenForm] = useState(false);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    onError(null);
    try {
      await action();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  function handleSignIn(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const response = mode === "register" ? await register(email, password) : await login(email, password);
      setPassword("");
      onUserChange(response.user);
      onNotice(`Signed in as ${response.user.email}`);
    });
  }

  function handleSaveToken(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const response = await saveGithubToken(githubToken);
      setGithubToken("");
      setShowTokenForm(false);
      onUserChange(response.user);
      onNotice(`GitHub token saved${response.githubLogin ? ` for @${response.githubLogin}` : ""}. You can now index private repositories it can access.`);
    });
  }

  function handleRemoveToken() {
    void run(async () => {
      const response = await removeGithubToken();
      onUserChange(response.user);
      onNotice("GitHub token removed. Only public repositories can be indexed.");
    });
  }

  if (checking) {
    return (
      <section className="auth-panel" aria-label="Authentication" aria-busy="true">
        <div>
          <span className="eyebrow">Workspace access</span>
          <strong>Checking session…</strong>
        </div>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="auth-panel" aria-label="Authentication">
        <div>
          <span className="eyebrow">Workspace access</span>
          <strong>Sign in to index repositories</strong>
        </div>
        <form className="auth-controls" onSubmit={handleSignIn}>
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
      </section>
    );
  }

  return (
    <section className="auth-panel" aria-label="Authentication">
      <div>
        <span className="eyebrow">Workspace access</span>
        <strong>{user.email}</strong>
        <span className="auth-detail">
          {user.hasGithubToken ? "GitHub token saved: private repositories enabled" : "Public repositories only"}
        </span>
      </div>
      <div className="auth-controls">
        {showTokenForm ? (
          <form className="auth-controls" onSubmit={handleSaveToken}>
            <input
              value={githubToken}
              onChange={(event) => setGithubToken(event.target.value)}
              aria-label="GitHub personal access token"
              type="password"
              placeholder="GitHub token (repo read access)"
              autoComplete="off"
              required
            />
            <button type="submit" disabled={busy}>
              Save token
            </button>
            <button type="button" className="secondary-command" onClick={() => setShowTokenForm(false)}>
              Cancel
            </button>
          </form>
        ) : (
          <>
            <button type="button" className="secondary-command" onClick={() => setShowTokenForm(true)} disabled={busy}>
              <KeyRound aria-hidden="true" />
              {user.hasGithubToken ? "Replace GitHub token" : "Add GitHub token"}
            </button>
            {user.hasGithubToken && (
              <button type="button" className="secondary-command" onClick={handleRemoveToken} disabled={busy}>
                Remove token
              </button>
            )}
          </>
        )}
        <button type="button" className="secondary-command" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    </section>
  );
}
