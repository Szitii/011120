export type Payload =
  | { kind: "message"; text: string; previews: string[] }
  | { kind: "voice"; durationMs: number }
  | { kind: "favorite" };

export type Delivery =
  | { phase: "idle" }
  | { phase: "sending"; key: string; payload: Payload }
  | { phase: "failed" | "sent"; key: string };

type Event = Exclude<Delivery, { phase: "idle" }> | { phase: "reset" };

export function delivery(state: Delivery, event: Event): Delivery {
  switch (event.phase) {
    case "reset": return { phase: "idle" };
    case "sending": return event;
    case "failed":
    case "sent": return state.phase === "sending" && state.key === event.key ? event : state;
    default: return event satisfies never;
  }
}
