"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("MG Road, Bengaluru");
  const [diet, setDiet] = useState<(typeof DIETS)[number]>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function toggleAllergen(tag: string) {
    setAllergens((prev) =>
      prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const payload =
        mode === "login"
          ? { email, password }
          : {
              email,
              password,
              name,
              city,
              address,
              diet,
              allergens,
              defaultBudgetRupees: budget,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? "Authentication failed.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="studio-shell" style={{ flexDirection: "column", padding: "0 16px" }}>
      <svg className="bg-decor" viewBox="0 0 1440 900" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <radialGradient id="authOrb1" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#cbd5e1" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#cbd5e1" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="authOrb2" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fdba74" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#fdba74" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="380" cy="420" r="280" fill="url(#authOrb1)" />
        <circle cx="1100" cy="240" r="260" fill="url(#authOrb2)" />
        <path d="M0 0 H420 C310 90 190 145 0 210 Z" fill="#e2e8f0" opacity="0.42" />
        <path d="M1440 900 H820 C1020 775 1230 695 1440 650 Z" fill="#dbeafe" opacity="0.35" />
      </svg>

      <header className="topbar" style={{ position: "relative", zIndex: 1 }}>
        <div className="brand-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ color: "var(--accent)" }}>✦</span>
          <span>Twiggy Genie</span>
        </div>
      </header>

      <div className="auth-card">
        <h1 className="serif" style={{ margin: "0 0 6px", fontSize: 30, textAlign: "center" }}>
          {mode === "login" ? "Welcome back" : "Create your account"}
        </h1>
        <p style={{ margin: "0 0 20px", fontSize: 13.5, color: "var(--text-muted)", textAlign: "center" }}>
          {mode === "login"
            ? "Sign in to order safely with Twiggy Genie"
            : "Set your dietary guardrails and delivery city"}
        </p>

        <div className="auth-tabs">
          <button
            type="button"
            className={`auth-tab ${mode === "login" ? "active" : ""}`}
            onClick={() => {
              setMode("login");
              setError(null);
            }}
          >
            Log In
          </button>
          <button
            type="button"
            className={`auth-tab ${mode === "signup" ? "active" : ""}`}
            onClick={() => {
              setMode("signup");
              setError(null);
            }}
          >
            Sign Up
          </button>
        </div>

        {error && <div className="error-box">{error}</div>}

        <form onSubmit={handleSubmit}>
          {mode === "signup" && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div className="field">
                <label>Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav"
                />
              </div>

              <div className="field">
                <label>City</label>
                <select value={city} onChange={(e) => setCity(e.target.value)}>
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className="field">
            <label>Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </div>

          <div className="field">
            <label>Password</label>
            <input
              type="password"
              required
              minLength={mode === "signup" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "signup" ? "Min 8 characters" : "Enter your password"}
            />
          </div>

          {mode === "signup" && (
            <>
              <div className="field">
                <label>Delivery Address</label>
                <input
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Street, Area, City"
                />
              </div>

              <div className="field">
                <label>Diet</label>
                <div className="diet-grid">
                  {DIETS.map((d) => (
                    <button
                      type="button"
                      key={d}
                      className={`diet-pill ${diet === d ? "active" : ""}`}
                      onClick={() => setDiet(d)}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>Allergens</label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {ALLERGENS.map((a) => (
                    <button
                      type="button"
                      key={a}
                      className={`pill ${allergens.includes(a) ? "pill-danger" : ""}`}
                      onClick={() => toggleAllergen(a)}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>Default Budget (₹)</label>
                <input
                  type="number"
                  min={50}
                  max={100000}
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                />
              </div>
            </>
          )}

          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: "100%", marginTop: 8, padding: "11px 16px", fontSize: 14 }}
            disabled={loading}
          >
            {loading ? "Please wait..." : mode === "login" ? "Log In" : "Create Account"}
          </button>
        </form>
      </div>
    </div>
  );
}
