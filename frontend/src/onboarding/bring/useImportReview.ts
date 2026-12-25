import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useRef, useState } from "react";
import type { PersonaTemplate } from "../../../../contracts/chat";
import { ApiProblemError } from "../../api/errors";
import type { CompanionIdentity, ImportReview } from "../../contracts";
import { keepCardPicture } from "../card-picture";
import { canKeep, importReviewDefaults, type ImportReviewSource } from "../chat-log-import";
import { provenanceOfImport, saveCompanionProvenance, type CompanionProvenanceRecord } from "../companion-provenance";
import { cutNotes, type SendableCard } from "../import-card";
import type { BringShell, Method, Step } from "./shell";

/**
 * What came out of an import, whichever way it came in: what of it is ticked, how it will be answered, and the approval
 * that makes the companion. The import is remembered on this phone, so that one left half gone through can be taken up again.
 */
export function useImportReview({ api, ownerId, existingCompanionId, keys, mounted, run, say, goTo }: Omit<BringShell, "openReview">, { reloadRoster, onCreated }: {
  reloadRoster: () => void;
  onCreated: (identity: CompanionIdentity, approvedFields: string[], connectionKind?: "key", picture?: string) => void;
}) {
  const [imported, setImported] = useState<{
    identity: CompanionIdentity;
    fields: string[];
    kind?: "key";
    provenance?: CompanionProvenanceRecord;
  }>();
  const reviewBackStep = useRef<Step>("details");
  const [savedImportId, setSavedImportId] = useState<string>();
  const reviewKey = ownerId ? `companion:import-review:v1:${ownerId}:${existingCompanionId ?? "new"}` : undefined;
  const [review, setReview] = useState<ImportReview & { confirmExamples: boolean; source: ImportReviewSource; notes: string[] }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [connectionKind, setConnectionKind] = useState<"key">();
  const candidates = review?.draft?.candidates ?? [];
  const required = candidates.find(item => item.field === "displayName" && canKeep(item));

  useEffect(() => {
    if (!reviewKey || !api.getCompanionImport) return;
    let current = true;
    void AsyncStorage.getItem(reviewKey).then(value => {
      if (current && value) setSavedImportId(value);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [api, reviewKey]);

  function showReview(result: ImportReview, source: ImportReviewSource, sent?: SendableCard) {
    const defaults = importReviewDefaults(result, !!existingCompanionId, source);
    setReview({ ...result, confirmExamples: defaults.confirmExamples, source, notes: [...(sent?.notes ?? []), ...cutNotes(result.findings, sent?.lengths)] });
    setSelected(sent?.book ? (result.draft?.candidates ?? []).filter(canKeep).map(item => item.id) : defaults.selected);
    goTo("review");
  }

  async function clearSavedReview() {
    if (reviewKey) await AsyncStorage.removeItem(reviewKey).catch(() => undefined);
    if (mounted.current) setSavedImportId(undefined);
  }

  /** It was approved before, and only the answer got lost: importing it again would make a second one. */
  async function alreadyApproved() {
    await clearSavedReview();
    if (!mounted.current) return;
    setReview(undefined);
    goTo("entry");
    say(existingCompanionId ? "这份资料已经更新好了，不用再导入。" : "这位家机已经建好了，在小家里。");
    reloadRoster();
  }

  function resumeReview() {
    if (!savedImportId || !api.getCompanionImport) return;
    const id = savedImportId;
    void run(async () => {
      try {
        const result = await api.getCompanionImport!(id);
        if (!mounted.current) return;
        if (result.status === "REVIEWABLE") showReview(result, "resume");
        else if (result.status === "APPROVED") await alreadyApproved();
        else {
          await clearSavedReview();
          if (mounted.current) say("上次的资料已无法继续编辑，请重新导入。");
        }
      } catch (error) {
        if (error instanceof ApiProblemError && error.status === 404) await clearSavedReview();
        throw error;
      }
    });
  }

  async function openReview(result: ImportReview, source: ImportReviewSource, returnTo: Step = "details", sent?: SendableCard) {
    reviewBackStep.current = returnTo;
    if (reviewKey && result.status === "REVIEWABLE") {
      await AsyncStorage.setItem(reviewKey, result.id).catch(() => undefined);
      if (!mounted.current) return;
      setSavedImportId(result.id);
    }
    showReview(result, source, sent);
  }

  function approve(kind: "key" | undefined, { template, method, picture: cardPicture }: { template?: PersonaTemplate; method: Method; picture?: Uint8Array }) {
    if (!review || !required) return;
    const ids = [...selected].sort();
    void run(async () => {
      let identity: CompanionIdentity;
      try {
        identity = await api.approveCompanionImport(review.id, ids, existingCompanionId,
          keys.forRequest("approve", [review.id, ids, existingCompanionId]));
      } catch (error) {
        const state = error instanceof ApiProblemError && error.status === 409 && error.code === "INVALID_STATE"
          ? await api.getCompanionImport?.(review.id).catch(() => undefined) : undefined;
        if (state?.status !== "APPROVED") throw error;
        await alreadyApproved();
        return;
      }
      await clearSavedReview();
      if (!mounted.current) return;
      const fields = candidates.filter(item => ids.includes(item.id)).map(item => item.field);
      const isTemplate = !existingCompanionId && reviewBackStep.current === "templates" && !!template;
      let savedProvenance: CompanionProvenanceRecord | undefined;
      if (!existingCompanionId) {
        savedProvenance = provenanceOfImport(review, { template: isTemplate ? template : undefined, method }, identity.displayName);
        if (ownerId) {
          await saveCompanionProvenance(ownerId, identity.companionId, savedProvenance).catch(() => undefined);
        }
      }
      if (reviewBackStep.current === "templates" && api.chat?.getPersona && api.chat.savePersona) {
        setImported({ identity, fields, kind, provenance: savedProvenance });
      } else {
        const picture = !existingCompanionId && review.source === "card" && method === "card" && cardPicture
          ? await keepCardPicture(cardPicture).catch(() => undefined) : undefined;
        if (mounted.current) onCreated(identity, fields, kind, picture);
      }
    });
  }

  return {
    review, candidates,
    /** The name: without one that was allowed there is nothing to approve. */
    required,
    selected, setSelected,
    backStep: reviewBackStep,
    open: openReview,
    /** One that was left earlier, still waiting. */
    waiting: savedImportId !== undefined, resume: resumeReview, forget: clearSavedReview,
    connectionKind, setConnectionKind,
    approve,
    /** Made from a template: its persona is shown once more before the page closes. */
    imported,
  };
}

export type Reviewing = ReturnType<typeof useImportReview>;
export type BroughtCompanion = NonNullable<Reviewing["imported"]>;
