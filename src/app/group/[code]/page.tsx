"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

const ALLERGEN_OPTIONS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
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
    <div style={{ minHeight: "100dvh", padding: "24px 16px 48px", background: "var(--bg-base)" }}>
      <div style={{ maxWidth: 1040, margin: "0 auto", display: "grid", gap: 18 }}>
        <header
          className="panel"
          style={{
            padding: "18px 22px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--accent)" }}>
              Twiggy Genie · Group Order
            </div>
            <h1 className="serif" style={{ margin: "4px 0 2px", fontSize: 26 }}>
              {groupOrder.restaurant.name}
            </h1>
            <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
              {groupOrder.restaurant.cuisine} · {groupOrder.restaurant.city} · Rating {groupOrder.restaurant.rating}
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
            <span className="pill">Total: ₹{groupOrder.totalRupees}</span>
          </div>
        </header>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))",
            gap: 18,
            alignItems: "start",
          }}
        >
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
                    const active = allergens.includes(a);
                    return (
                      <button
                        key={a}
                        type="button"
                        className={`pill ${active ? "pill-danger" : ""}`}
                        onClick={() =>
                          setAllergens((prev) =>
                            prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
                          )
                        }
                      >
                        {a}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            <section className="panel" style={{ padding: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 12 }}>
                <h2 className="panel-title">Menu ({filteredDishes.length})</h2>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search dishes..."
                  style={{
                    padding: "7px 11px",
                    borderRadius: 10,
                    border: "1px solid var(--border-warm)",
                    fontSize: 13,
                    width: 180,
                  }}
                />
              </div>

              {actionError && (
                <div className="error-box" style={{ marginBottom: 12 }}>
                  {actionError}
                </div>
              )}

              <div style={{ display: "grid", gap: 10, maxHeight: 460, overflowY: "auto" }}>
                {filteredDishes.map((dish) => (
                  <div key={dish.id} className="cart-item" style={{ paddingBottom: 10 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{dish.name}</div>
                      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        ₹{dish.priceRupees} · {dish.vegType}
                        {dish.jainFriendly ? " · Jain" : ""} · Spice {dish.spiceLevel}/5
                        {dish.allergens.length > 0 ? ` · Contains: ${dish.allergens.join(", ")}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={!isOpenForEdits || busyDishId === dish.id}
                      onClick={() => void handleAddDish(dish.id)}
                    >
                      {busyDishId === dish.id ? "Adding..." : "Add"}
                    </button>
                  </div>
                ))}
                {filteredDishes.length === 0 && (
                  <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                    No dishes match your dietary filters.
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Right: Live Group Cart */}
          <section className="panel" style={{ padding: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h2 className="panel-title">Live Group Cart ({groupOrder.itemCount} items)</h2>
              <span style={{ fontSize: 14, fontWeight: 700 }}>₹{groupOrder.totalRupees}</span>
            </div>

            {groupOrder.participants.length === 0 ? (
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                No items added yet. Enter your name and add dishes from the menu!
              </div>
            ) : (
              <div style={{ display: "grid", gap: 14 }}>
                {groupOrder.participants.map((p, idx) => (
                  <div
                    key={`${p.participantName}-${idx}`}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      border: "1px solid var(--border-warm)",
                      background: "rgba(255,255,255,0.7)",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                      <strong style={{ fontSize: 13.5 }}>
                        {p.participantName} {p.isMine ? "(You)" : ""}
                      </strong>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-muted)" }}>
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
                            <div className="qty-controls">
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => void handleUpdateItem(item.id, item.quantity - 1)}
                              >
                                -
                              </button>
                              <span style={{ fontSize: 12.5, minWidth: 16, textAlign: "center" }}>
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => void handleUpdateItem(item.id, item.quantity + 1)}
                              >
                                +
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
  );
}
