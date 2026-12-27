"use client";

import { Home, Minus, Plus, Search, Sparkles, Star, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

const ALLERGEN_OPTIONS = [
  { id: "peanut", label: "Peanut" },
  { id: "tree_nut", label: "Tree Nut" },
  { id: "dairy", label: "Dairy" },
  { id: "gluten", label: "Gluten" },
  { id: "soy", label: "Soy" },
  { id: "egg", label: "Egg" },
  { id: "shellfish", label: "Shellfish" },
] as const;

type DietOption = "veg" | "jain" | "eggetarian" | "nonveg";

interface GroupDish {
  id: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  pricePaise: number;
  priceRupees: number;
  rating: number;
}

interface GroupOrderView {
  id: string;
  shareCode: string;
  status: "OPEN" | "LOCKED" | "PLACED" | "CANCELLED";
  isExpired: boolean;
  expiresAt: string;
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    openHours: string;
    isOpenNow: boolean;
  };
  participants: Array<{
    participantName: string;
    isMine: boolean;
    subtotalPaise: number;
    subtotalRupees: number;
    items: Array<{
      id: string;
      dishId: string;
      dishName: string;
      quantity: number;
      unitPriceRupees: number;
      lineTotalRupees: number;
    }>;
  }>;
  itemCount: number;
  totalRupees: number;
}

function getOrCreateToken(code: string): string {
  const key = `twiggy_group_token_${code}`;
  let existing = typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
  if (!existing) {
    existing =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    if (typeof window !== "undefined") {
      window.localStorage.setItem(key, existing);
    }
  }
  return existing;
}

export default function GroupOrderJoinPage() {
  const params = useParams<{ code: string }>();
  const code = params.code;

  const [participantToken, setParticipantToken] = useState("");
  const [participantName, setParticipantName] = useState("");
  const [diet, setDiet] = useState<DietOption>("nonveg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [search, setSearch] = useState("");

  const [groupOrder, setGroupOrder] = useState<GroupOrderView | null>(null);
  const [dishes, setDishes] = useState<GroupDish[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyDishId, setBusyDishId] = useState<string | null>(null);

  useEffect(() => {
    const token = getOrCreateToken(code);
    setParticipantToken(token);
    const savedName = window.localStorage.getItem("twiggy_group_name") ?? "";
    setParticipantName(savedName);
  }, [code]);

  const loadGroup = useCallback(async (token: string) => {
    try {
      const res = await fetch(`/api/group-orders/${code}`, {
        headers: token ? { "x-participant-token": token } : undefined,
      });
      const data = (await res.json()) as {
        groupOrder?: GroupOrderView;
        dishes?: GroupDish[];
        error?: { message?: string };
      };
      if (!res.ok || !data.groupOrder) {
        setError(data.error?.message ?? "Group order not found.");
        return;
      }
      setGroupOrder(data.groupOrder);
      setDishes(data.dishes ?? []);
      setError(null);
    } catch {
      setError("Unable to load group order.");
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    if (!participantToken) return;
    void loadGroup(participantToken);

    const es = new EventSource(
      `/api/group-orders/${code}/stream?token=${encodeURIComponent(participantToken)}`
    );
    es.onmessage = (ev) => {
      try {
        const updated = JSON.parse(ev.data) as GroupOrderView;
        setGroupOrder(updated);
      } catch {
        // ignore
      }
    };
    return () => {
      es.close();
    };
  }, [code, participantToken, loadGroup]);

  const filteredDishes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dishes.filter((d) => {
      if (diet === "jain" && (d.vegType !== "veg" || !d.jainFriendly)) return false;
      if (diet === "veg" && d.vegType !== "veg") return false;
      if (diet === "eggetarian" && d.vegType === "nonveg") return false;
      if (allergens.some((a) => d.allergens.includes(a))) return false;
      if (q && !d.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [dishes, diet, allergens, search]);

  async function handleAddDish(dishId: string) {
    const cleanName = participantName.trim();
    if (!cleanName) {
      setActionError("Please enter your name first so your friends know whose item it is.");
      return;
    }
    window.localStorage.setItem("twiggy_group_name", cleanName);
    setActionError(null);
    setBusyDishId(dishId);
    try {
      const res = await fetch(`/api/group-orders/${code}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          participantName: cleanName,
          participantToken,
          dishId,
          quantity: 1,
          diet,
          allergens,
        }),
      });
      const data = (await res.json()) as {
        groupOrder?: GroupOrderView;
        error?: { message?: string };
      };
      if (!res.ok || !data.groupOrder) {
        setActionError(data.error?.message ?? "Could not add dish.");
        return;
      }
      setGroupOrder(data.groupOrder);
    } finally {
      setBusyDishId(null);
    }
  }

  async function handleUpdateItem(itemId: string, quantity: number) {
    setActionError(null);
    const res = await fetch(`/api/group-orders/${code}/items`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participantToken, itemId, quantity }),
    });
    const data = (await res.json()) as {
      groupOrder?: GroupOrderView;
      error?: { message?: string };
    };
    if (!res.ok || !data.groupOrder) {
      setActionError(data.error?.message ?? "Could not update item.");
      return;
    }
    setGroupOrder(data.groupOrder);
  }

  if (loading) {
    return (
      <div className="studio-shell" style={{ alignItems: "center", justifyContent: "center" }}>
        Loading group order...
      </div>
    );
  }

  if (error || !groupOrder) {
    return (
      <div className="studio-shell" style={{ alignItems: "center", justifyContent: "center", padding: 24 }}>
        <div className="panel" style={{ maxWidth: 460, width: "100%", padding: 24 }}>
          <h2 className="serif" style={{ marginTop: 0 }}>Group Order Unavailable</h2>
          <p style={{ color: "var(--text-muted)", fontSize: 14 }}>{error}</p>
        </div>
      </div>
    );
  }

  const isOpenForEdits =
    groupOrder.status === "OPEN" && !groupOrder.isExpired && groupOrder.restaurant.isOpenNow;

  return (
    <div className="studio-shell">
      <svg className="bg-decor" viewBox="0 0 1440 900" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <radialGradient id="groupOrb1" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#cbd5e1" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#cbd5e1" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="groupOrb2" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fdba74" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#fdba74" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="380" cy="460" r="280" fill="url(#groupOrb1)" />
        <circle cx="1120" cy="240" r="260" fill="url(#groupOrb2)" />
        <path d="M0 0 H420 C310 90 190 145 0 210 Z" fill="#e2e8f0" opacity="0.42" />
        <path d="M1440 900 H820 C1020 775 1230 695 1440 650 Z" fill="#dbeafe" opacity="0.35" />
      </svg>

      <aside className="sidebar">
        <div className="sidebar-group">
          <div className="logo-mark" title="Twiggy Genie">
            <Sparkles size={20} strokeWidth={2.2} />
          </div>
          <Link href="/" className="nav-icon-btn" title="Back to Genie" aria-label="Back to Genie">
            <Home size={19} strokeWidth={2} />
          </Link>
        </div>
      </aside>

      <div className="workspace" style={{ overflowY: "auto" }}>
        <header className="topbar">
          <div className="brand-title">Twiggy Genie</div>
          <div className="topbar-right">
            <div className="mcp-pill">
              <span className="mcp-dot" />
              <span>Group Order · {groupOrder.restaurant.name}</span>
            </div>
          </div>
        </header>

        <div className="group-page-wrap">
          <header className="panel group-header-card">
            <div>
              <div
                className="inline-icon-meta"
                style={{
                  fontSize: 11.5,
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  color: "var(--accent)",
                  marginBottom: 4,
                }}
              >
                <Users size={13} /> Group Order
              </div>
              <h1 className="serif" style={{ margin: "2px 0", fontSize: 26 }}>
                {groupOrder.restaurant.name}
              </h1>
              <div className="inline-icon-meta" style={{ fontSize: 13, color: "var(--text-muted)" }}>
                <span>{groupOrder.restaurant.cuisine}</span>
                <span>·</span>
                <span>{groupOrder.restaurant.city}</span>
                <span>·</span>
                <span className="inline-icon-meta">
                  <Star size={13} fill="#f59e0b" color="#f59e0b" /> {groupOrder.restaurant.rating}
                </span>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className={`pill ${isOpenForEdits ? "pill-accent" : "pill-danger"}`}>
                {groupOrder.isExpired
                  ? "EXPIRED"
                  : !groupOrder.restaurant.isOpenNow
                    ? "CLOSED"
                    : groupOrder.status}
              </span>
              <span className="pill" style={{ fontWeight: 700 }}>
                Total: ₹{groupOrder.totalRupees}
              </span>
            </div>
          </header>

          <div className="group-columns">
          {/* Left: Your Info + Menu */}
          <div style={{ display: "grid", gap: 16 }}>
            <section className="panel" style={{ padding: 18 }}>
              <h2 className="panel-title" style={{ marginBottom: 12 }}>
                Your Details &amp; Dietary Filter
              </h2>
              <div className="field">
                <label>Your Name</label>
                <input
                  value={participantName}
                  onChange={(e) => setParticipantName(e.target.value)}
                  placeholder="Enter your name (e.g. Rohan)"
                />
              </div>

              <div className="field">
                <label>Diet</label>
                <div className="diet-grid">
                  {(["veg", "jain", "eggetarian", "nonveg"] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      className={`diet-pill ${diet === d ? "active" : ""}`}
                      onClick={() => setDiet(d)}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label>Allergens to Exclude</label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {ALLERGEN_OPTIONS.map((a) => {
                    const active = allergens.includes(a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        className={`filter-pill ${active ? "danger" : ""}`}
                        onClick={() =>
                          setAllergens((prev) =>
                            prev.includes(a.id) ? prev.filter((x) => x !== a.id) : [...prev, a.id]
                          )
                        }
                      >
                        {a.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            <section className="panel" style={{ padding: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
                <h2 className="panel-title">Menu ({filteredDishes.length})</h2>
                <div className="group-search-box">
                  <Search size={14} color="var(--text-muted)" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search dishes..."
                    style={{
                      border: "none",
                      outline: "none",
                      background: "transparent",
                      fontSize: 13,
                      width: "100%",
                      color: "var(--text)",
                    }}
                  />
                </div>
              </div>

              {actionError && (
                <div className="error-box" style={{ marginBottom: 12 }}>
                  {actionError}
                </div>
              )}

              <div className="group-menu-list">
                {filteredDishes.map((dish) => {
                  const dotColor =
                    dish.vegType === "veg" ? "#16a34a" : dish.vegType === "egg" ? "#d97706" : "#dc2626";
                  return (
                    <div key={dish.id} className="cart-item" style={{ paddingBottom: 10 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                          <span className="veg-indicator" style={{ borderColor: dotColor }}>
                            <span style={{ background: dotColor }} />
                          </span>
                          <span style={{ fontSize: 14, fontWeight: 600 }}>{dish.name}</span>
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
                          ₹{dish.priceRupees} · Spice {dish.spiceLevel}/5
                          {dish.jainFriendly ? " · Jain" : ""}
                          {dish.allergens.length > 0 ? ` · Contains: ${dish.allergens.join(", ")}` : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary inline-icon-btn"
                        disabled={!isOpenForEdits || busyDishId === dish.id}
                        onClick={() => void handleAddDish(dish.id)}
                      >
                        <Plus size={13} />
                        <span>{busyDishId === dish.id ? "Adding..." : "Add"}</span>
                      </button>
                    </div>
                  );
                })}
                {filteredDishes.length === 0 && (
                  <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                    No dishes match your dietary filters.
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Right: Live Group Cart */}
          <section className="panel group-cart-panel">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h2 className="panel-title">
                Live Group Cart ({groupOrder.itemCount} {groupOrder.itemCount === 1 ? "item" : "items"})
              </h2>
              <span style={{ fontSize: 15, fontWeight: 700, color: "var(--accent)" }}>
                ₹{groupOrder.totalRupees}
              </span>
            </div>

            {groupOrder.participants.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                No items added yet. Enter your name and add dishes from the menu!
              </div>
            ) : (
              <div style={{ display: "grid", gap: 12 }}>
                {groupOrder.participants.map((p, idx) => (
                  <div
                    key={`${p.participantName}-${idx}`}
                    style={{
                      padding: 12,
                      borderRadius: 14,
                      border: p.isMine ? "1px solid rgba(234, 88, 12, 0.35)" : "1px solid var(--border-warm)",
                      background: p.isMine ? "rgba(255, 247, 237, 0.6)" : "rgba(255,255,255,0.75)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <strong style={{ fontSize: 13.5 }}>{p.participantName}</strong>
                        {p.isMine && (
                          <span className="pill pill-accent" style={{ fontSize: 10.5, padding: "1px 7px" }}>
                            You
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>
                        ₹{p.subtotalRupees}
                      </span>
                    </div>
                    <div style={{ display: "grid", gap: 8 }}>
                      {p.items.map((item) => (
                        <div key={item.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <div style={{ fontSize: 13 }}>
                            {item.dishName} · ₹{item.lineTotalRupees}
                          </div>
                          {p.isMine && isOpenForEdits ? (
                            <div className="qty-stepper">
                              <button
                                type="button"
                                className="qty-stepper-btn"
                                aria-label={item.quantity === 1 ? `Remove ${item.dishName}` : `Decrease ${item.dishName}`}
                                onClick={() => void handleUpdateItem(item.id, item.quantity - 1)}
                              >
                                {item.quantity === 1 ? <Trash2 size={12} /> : <Minus size={12} />}
                              </button>
                              <span className="qty-stepper-val">{item.quantity}</span>
                              <button
                                type="button"
                                className="qty-stepper-btn"
                                aria-label={`Increase ${item.dishName}`}
                                onClick={() => void handleUpdateItem(item.id, item.quantity + 1)}
                              >
                                <Plus size={12} />
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                              ×{item.quantity}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
        </div>
      </div>
    </div>
  );
}
