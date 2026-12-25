import { useCallback, useEffect, useRef, useState } from "react";
import type { OwnerBirthDate } from "../../../contracts/chat";
import type { ChatClient } from "../chat/client";
import { ApiProblemError } from "../adapters/real-api";
import { createFreshness, OWN_DETAILS_MS } from "../state/freshness";
import { checkBirthDate, reconcileBirthDate } from "./birth-date";

export function useBirthDate(
  client: ChatClient | undefined, active: boolean,
  pending?: () => Promise<string | null>, clearPending?: () => Promise<void>,
) {
  const [value, setValue] = useState<OwnerBirthDate>();
  const manualWrites = useRef(0);
  const [read] = useState(() => createFreshness(OWN_DETAILS_MS));
  const setBirthDate = client?.saveOwnerBirthDate;
  const readBirthDate = client?.ownerBirthDate;
  useEffect(() => {
    if (!active || !readBirthDate || !setBirthDate || read.holds(readBirthDate)) return;
    let current = true;
    const version = manualWrites.current;
    const isCurrent = () => current && version === manualWrites.current;
    void (async () => {
      const staged = await pending?.().catch(() => null);
      if (!isCurrent()) return;
      let result = await readBirthDate();
      if (!isCurrent()) return;
      if (!result.birthDate && staged && checkBirthDate(staged) === "adult") {
        try {
          result = await setBirthDate(staged);
        } catch (error) {
          if (!(error instanceof ApiProblemError && error.code === "BIRTH_DATE_SET")) throw error;
          if (!isCurrent()) return;
          result = await readBirthDate();
        }
      }
      if (!isCurrent()) return;
      setValue(previous => reconcileBirthDate(previous, result));
      read.mark(readBirthDate);
      if (staged && result.birthDate) await clearPending?.().catch(() => undefined);
    })().catch(() => undefined);
    return () => { current = false; };
  }, [active, pending, clearPending, readBirthDate, setBirthDate, read]);

  const reload = useCallback(async () => {
    const next = await readBirthDate?.();
    if (next) setValue(previous => reconcileBirthDate(previous, next));
  }, [readBirthDate]);
  const save = useCallback(async (date: string) => {
    if (!setBirthDate) throw new Error("暂时无法保存生日");
    manualWrites.current++;
    const next = await setBirthDate(date);
    if (!next.birthDate) throw new Error("生日尚未确认");
    setValue(next);
    await clearPending?.().catch(() => undefined);
  }, [clearPending, setBirthDate]);
  return { value, reload, save };
}
