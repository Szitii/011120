import type { RefObject } from "react";
import type { ClientApi, ImportReview } from "../../contracts";
import type { useCommandKeys } from "../../state/useCommandKeys";
import type { ImportReviewSource } from "../chat-log-import";
import type { SendableCard } from "../import-card";

export type Step = "templates" | "entry" | "rename" | "details" | "review" | "reply" | "external" | "agent-choice" | "agent-identity";
/** How the words on the page called "details" come in. */
export type Method = "card" | "manual" | "chat-log" | "letter" | "export";

/** What every way of bringing a companion gets from the page around it. The page asks the server for one thing at a time. */
export interface BringShell {
  api: ClientApi;
  ownerId?: string;
  /** Set when a companion that lives here already is given something more. */
  existingCompanionId?: string;
  keys: ReturnType<typeof useCommandKeys>;
  /** Something is on its way: `busy` for what is drawn, `pending` for what is tapped before that is drawn. */
  busy: boolean;
  pending: RefObject<boolean>;
  /** False once the page is gone: what arrives then changes nothing. */
  mounted: RefObject<boolean>;
  /** Does one thing, and says why when it fails. */
  run: (work: () => Promise<void>) => Promise<void>;
  say: (message: string) => void;
  goTo: (step: Step) => void;
  /** What came out of it, to be gone through before anything is kept. `returnTo`: where Back leads from there. */
  openReview: (result: ImportReview, source: ImportReviewSource, returnTo?: Step, sent?: SendableCard) => Promise<void>;
}
