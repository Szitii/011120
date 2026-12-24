import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { LegalDocument } from "../../../contracts/legal";
import { agreeToPapers, legalAnswers, putOffPapers, settleLegal, type LegalApi, type LegalGate } from "./legal-consent";

export type LegalConsent = ReturnType<typeof useLegalConsent>;

/** `gate` undefined: nothing to ask. The first look after signing in runs beside the app and never holds it up. */
export function useLegalConsent(api: LegalApi, userId: string) {
  const [gate, setGate] = useState<LegalGate | { kind: "checking" }>();
  const answers = useMemo(() => legalAnswers(AsyncStorage, userId), [userId]);
  const turn = useRef(0);
  const open = useRef(false);
  const refusals = useRef(0);

  const show = useCallback((next: LegalGate | { kind: "checking" } | undefined) => {
    open.current = !!next;
    setGate(next);
  }, []);
  const check = useCallback(async () => {
    const current = ++turn.current;
    const next = await settleLegal(api, answers, refusals.current);
    if (current === turn.current) show(next);
  }, [api, answers, show]);

  useEffect(() => {
    void check();
    return () => { turn.current++; };
  }, [check]);

  return {
    gate,
    /** A request was answered LEGAL_CONSENT_REQUIRED. Several come at once: the first one opens the page. */
    refused: () => {
      if (open.current) return;
      refusals.current++;
      show({ kind: "checking" });
      void check();
    },
    /** Lets the app try again when nothing is missing any more; the next refusal brings the page back. */
    recheck: () => {
      refusals.current = 0;
      show({ kind: "checking" });
      void check();
    },
    agree: async (documents: readonly LegalDocument[]) => {
      await agreeToPapers(api, answers, documents);
      refusals.current = 0;
      show(undefined);
    },
    putOff: (documents: readonly LegalDocument[]) => {
      void putOffPapers(answers, documents);
      show(undefined);
    },
  };
}
