"use client";

import { Clock, MapPin, Plus, ShoppingBag, Star, Utensils } from "lucide-react";
import React, { useState } from "react";

/**
 * Strips bulleted lists and duplicate key-value summary lines when a rich card
 * already renders the structured restaurant, menu, or order details.
 */
export function stripRedundantCardText(text: string): string {
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (!t) return false;
      if (/^([-*•]|\d+\.)\s+/.test(t)) return false;
      if (/^(Order ID|Restaurant|Items|Total|Estimated|Delivery Address|ETA)\s*:/i.test(t)) {
        return false;
      }
      return true;
    })
    .map((line) => line.replace(/:\s*$/, "."))
    .join("\n")
    .trim();
}

/**
 * Only strip bulleted lists when the message renders a rich card for all listed
 * items (search/menu/order) and does not summarize a cart action (which has no
 * item-list card and relies on the assistant's text).
 */
export function shouldStripCardTextForTools(completedToolNames: string[]): boolean {
  const hasOrderCard = completedToolNames.some(
    (name) => name === "preview_order" || name === "place_order"
  );
  if (hasOrderCard) return true;

  const hasCatalogCard = completedToolNames.some(
    (name) => name === "search_restaurants" || name === "get_menu"
  );
  const hasCartAction = completedToolNames.some(
    (name) => name === "add_to_cart" || name === "update_cart_item" || name === "view_cart"
  );
  return hasCatalogCard && !hasCartAction;
}

export interface DishCardData {
  id: string;
  name: string;
  vegType: "veg" | "egg" | "nonveg" | string;
  jainFriendly?: boolean;
  spiceLevel?: number;
  allergens?: string[];
  priceRupees: number;
}

export interface RestaurantCardData {
  id: string;
  name: string;
  cuisine: string;
  rating: number;
  isOpenNow: boolean;
  etaMinutes: number;
  matchingDishes?: DishCardData[];
}

export interface OrderSummaryData {
  confirmationId?: string;
  id?: string;
  restaurant?: { name: string };
  restaurantName?: string;
  status?: string;
  items?: Array<{
    dishName: string;
    quantity: number;
    lineTotalPaise?: number;
    lineTotalRupees?: number;
  }>;
  subtotalPaise?: number;
  deliveryFeePaise?: number;
  taxPaise?: number;
  totalRupees: number;
  deliveryAddress: string;
  etaMinutes: number;
  requiresHighValueConfirmation?: boolean;
}

const FRIENDLY_LABELS: Record<string, { running: string; done: string; error: string }> = {
  search_restaurants: {
    running: "Searching nearby restaurants...",
    done: "Found matching restaurants",
    error: "Restaurant search failed",
  },
  get_menu: {
    running: "Loading restaurant menu...",
    done: "Loaded menu",
    error: "Could not load menu",
  },
  add_to_cart: {
    running: "Adding item to cart...",
    done: "Updated your cart",
    error: "Could not add item",
  },
  update_cart_item: {
    running: "Updating cart quantity...",
    done: "Updated cart item",
    error: "Could not update cart",
  },
  view_cart: {
    running: "Checking your cart...",
    done: "Checked cart",
    error: "Could not load cart",
  },
  preview_order: {
    running: "Calculating total & ETA...",
    done: "Prepared order summary",
    error: "Could not preview order",
  },
  place_order: {
    running: "Placing your order...",
    done: "Order placed",
    error: "Order placement blocked",
  },
  track_order: {
    running: "Checking live order status...",
    done: "Updated order status",
    error: "Could not track order",
  },
  cancel_order: {
    running: "Cancelling order...",
    done: "Order cancelled",
    error: "Could not cancel order",
  },
};

function VegDot({ vegType }: { vegType: string }) {
  const color =
    vegType === "veg" ? "#16a34a" : vegType === "egg" ? "#d97706" : "#dc2626";
  return (
    <span
      className="veg-indicator"
      title={vegType}
      style={{ borderColor: color }}
      aria-label={vegType}
    >
      <span style={{ background: color }} />
    </span>
  );
}

export function FriendlyToolBlock(props: {
  toolName: string;
  state: string;
  input: unknown;
  output: unknown;
  errorText?: string;
  onAddDish: (dishId: string) => void;
  onSendPrompt: (text: string) => void;
  onOpenCart: () => void;
  busyDishId: string | null;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const labels = FRIENDLY_LABELS[props.toolName] ?? {
    running: `Running ${props.toolName}...`,
    done: `Completed ${props.toolName}`,
    error: `${props.toolName} failed`,
  };
  const isErr = props.state === "output-error";
  const isDone = props.state === "output-available";
  const outObj =
    props.output && typeof props.output === "object"
      ? (props.output as Record<string, unknown>)
      : null;

  const restaurants =
    props.toolName === "search_restaurants" && isDone && outObj && Array.isArray(outObj.restaurants)
      ? (outObj.restaurants as RestaurantCardData[])
      : null;

  const label =
    props.toolName === "search_restaurants" && isDone && restaurants && restaurants.length === 0
      ? "No matching restaurants found"
      : isErr
        ? labels.error
        : isDone
          ? labels.done
          : labels.running;

  const menuDishes =
    props.toolName === "get_menu" && isDone && outObj && Array.isArray(outObj.dishes)
      ? (outObj.dishes as DishCardData[])
      : null;
  const menuRestaurant =
    props.toolName === "get_menu" && isDone && outObj && outObj.restaurant && typeof outObj.restaurant === "object"
      ? (outObj.restaurant as RestaurantCardData)
      : null;

  const orderSummary =
    (props.toolName === "preview_order" || props.toolName === "place_order") &&
    isDone &&
    outObj &&
    typeof outObj.totalRupees === "number"
      ? (outObj as unknown as OrderSummaryData)
      : null;

  const differentRestaurantErr = Boolean(
    isDone &&
    outObj &&
    outObj.ok === false &&
    outObj.error &&
    typeof outObj.error === "object" &&
    (outObj.error as { code?: string }).code === "DIFFERENT_RESTAURANT"
  );

  return (
    <div className="tool-card-wrap">
      <div className={`friendly-tool-pill ${isErr ? "is-error" : isDone ? "is-done" : "is-running"}`}>
        <span className="tool-status-dot" />
        <span>{label}</span>
        <button
          type="button"
          className="tool-trace-toggle"
          onClick={() => setShowRaw((v) => !v)}
        >
          {showRaw ? "Hide trace" : "Trace"}
        </button>
      </div>

      {showRaw && (
        <pre className="tool-raw-pre">
          {JSON.stringify(
            { input: props.input, output: props.output, error: props.errorText },
            null,
            2
          )}
        </pre>
      )}

      {!isDone && !isErr && (
        <div className="tool-skeleton-card" aria-hidden="true">
          <div className="skeleton-line wide" />
          <div className="skeleton-line mid" />
        </div>
      )}

      {props.toolName === "search_restaurants" && isDone && restaurants && restaurants.length === 0 && (
        <div className="contextual-action-row">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => props.onSendPrompt("Show me open restaurants near me")}
          >
            Show Open Restaurants
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => props.onSendPrompt("Suggest popular dishes within my budget")}
          >
            Popular Picks
          </button>
        </div>
      )}

      {(props.toolName === "add_to_cart" || props.toolName === "update_cart_item") &&
        isDone &&
        !differentRestaurantErr && (
          <div className="contextual-action-row">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => props.onSendPrompt("Preview my order")}
            >
              Preview &amp; Order
            </button>
            <button type="button" className="btn btn-sm" onClick={props.onOpenCart}>
              View Cart
            </button>
          </div>
        )}

      {differentRestaurantErr && (
        <div className="contextual-action-row">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => props.onSendPrompt("Yes, replace my cart with this dish")}
          >
            Replace Cart &amp; Add Dish
          </button>
        </div>
      )}

      {restaurants && restaurants.length > 0 && (
        <div className="restaurant-cards-grid">
          {restaurants.slice(0, 4).map((r) => (
            <div key={r.id} className="restaurant-card">
              <div className="restaurant-card-head">
                <div>
                  <div className="restaurant-card-title">{r.name}</div>
                  <div className="restaurant-card-sub">
                    <span>{r.cuisine}</span>
                    <span>·</span>
                    <span className="inline-icon-meta">
                      <Clock size={12} /> {r.etaMinutes}m
                    </span>
                    <span>·</span>
                    <span className="inline-icon-meta">
                      <Star size={12} fill="#f59e0b" color="#f59e0b" /> {r.rating}
                    </span>
                  </div>
                </div>
                <span className={`pill ${r.isOpenNow ? "pill-accent" : "pill-danger"}`}>
                  {r.isOpenNow ? "Open" : "Closed"}
                </span>
              </div>

              {r.matchingDishes && r.matchingDishes.length > 0 && (
                <div className="restaurant-card-dishes">
                  {r.matchingDishes.slice(0, 3).map((d) => (
                    <div key={d.id} className="mini-dish-row">
                      <div className="mini-dish-info">
                        <VegDot vegType={d.vegType} />
                        <span className="mini-dish-name">{d.name}</span>
                        <span className="mini-dish-price">₹{d.priceRupees}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm inline-icon-btn"
                        disabled={!r.isOpenNow || props.busyDishId === d.id}
                        onClick={() => props.onAddDish(d.id)}
                      >
                        <Plus size={12} />
                        <span>{props.busyDishId === d.id ? "..." : "Add"}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="restaurant-card-foot">
                <button
                  type="button"
                  className="btn btn-sm inline-icon-btn"
                  onClick={() => props.onSendPrompt(`Show me the menu for ${r.name}`)}
                >
                  <Utensils size={13} />
                  <span>View Full Menu</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {menuDishes && menuDishes.length > 0 && (
        <div className="menu-cards-wrap">
          {menuRestaurant && (
            <div className="menu-cards-head">
              <strong>{menuRestaurant.name}</strong>
              <span className="pill">{menuDishes.length} dishes</span>
            </div>
          )}
          <div className="menu-cards-grid">
            {menuDishes.slice(0, 4).map((d) => (
              <div key={d.id} className="menu-dish-card">
                <div className="menu-dish-top">
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <VegDot vegType={d.vegType} />
                    <span className="menu-dish-name">{d.name}</span>
                  </div>
                  <span className="menu-dish-price">₹{d.priceRupees}</span>
                </div>
                <div className="menu-dish-meta">
                  {d.jainFriendly && <span className="pill">Jain</span>}
                  {typeof d.spiceLevel === "number" && (
                    <span>Spice {d.spiceLevel}/5</span>
                  )}
                  {d.allergens && d.allergens.length > 0 && (
                    <span>Contains: {d.allergens.join(", ")}</span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary inline-icon-btn"
                  style={{ width: "100%", marginTop: 6, justifyContent: "center" }}
                  disabled={props.busyDishId === d.id}
                  onClick={() => props.onAddDish(d.id)}
                >
                  <ShoppingBag size={13} />
                  <span>{props.busyDishId === d.id ? "Adding..." : "Add to Cart"}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {orderSummary && (
        <div className="order-summary-card">
          <div className="order-summary-head">
            <div>
              <div className="order-summary-eyebrow">
                {props.toolName === "place_order" ? "Order Confirmed" : "Order Summary"}
              </div>
              <div className="order-summary-title">
                {orderSummary.restaurant?.name ?? orderSummary.restaurantName ?? "Restaurant"}
              </div>
            </div>
            <span className="pill pill-accent">
              {orderSummary.status ?? `ETA ${orderSummary.etaMinutes} min`}
            </span>
          </div>

          {orderSummary.items && orderSummary.items.length > 0 && (
            <div className="order-summary-items">
              {orderSummary.items.map((item, i) => (
                <div key={i} className="order-summary-row">
                  <span>
                    {item.dishName} × {item.quantity}
                  </span>
                  <span>
                    ₹
                    {item.lineTotalRupees ??
                      (item.lineTotalPaise !== undefined ? item.lineTotalPaise / 100 : 0)}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="order-summary-totals">
            {orderSummary.id && (
              <div className="order-summary-row muted">
                <span>Order ID</span>
                <span style={{ fontFamily: "ui-monospace, monospace", fontSize: 11.5 }}>
                  {orderSummary.id}
                </span>
              </div>
            )}
            <div className="order-summary-row muted">
              <span>Estimated ETA</span>
              <span>{orderSummary.etaMinutes} min</span>
            </div>
            <div className="order-summary-row muted">
              <span className="inline-icon-meta">
                <MapPin size={12} /> Delivery to
              </span>
              <span>{orderSummary.deliveryAddress}</span>
            </div>
            <div className="order-summary-row total">
              <span>Total</span>
              <span>₹{orderSummary.totalRupees}</span>
            </div>
          </div>

          {props.toolName === "place_order" && (
            <div className="contextual-action-row">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={props.onOpenCart}
              >
                Track Live Order
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => props.onSendPrompt("Start a new search for something else")}
              >
                Order Again
              </button>
            </div>
          )}

          {props.toolName === "preview_order" && (
            <div className="contextual-action-row">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() =>
                  props.onSendPrompt(
                    orderSummary.requiresHighValueConfirmation
                      ? "Yes, I confirm this high-value order over ₹2,000. Place it."
                      : "Yes, place my order"
                  )
                }
              >
                {orderSummary.requiresHighValueConfirmation
                  ? "Confirm High-Value Order (> ₹2,000)"
                  : "Confirm & Place Order"}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => props.onSendPrompt("Show my cart so I can edit items")}
              >
                Edit Cart
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
