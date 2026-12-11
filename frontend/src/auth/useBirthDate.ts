import { useCallback, useEffect, useState } from "react";
import type { OwnerBirthDate } from "../../../contracts/chat";
import type { ChatClient } from "../chat/client";
import { ApiProblemError } from "../adapters/real-api";
import { checkBirthDate } from "./birth-date";

export function useBirthDate(
  client: ChatClient | undefined, active: boolean,
  pending?: () => Promise<string | null>, clearPending?: () => Promise<void>,
) {
  const [value, setValue] = useState<OwnerBirthDate>();
  const setBirthDate = client?.saveOwnerBirthDate;
  const readBirthDate = client?.ownerBirthDate;
  useEffect(() => {
    if (!active || !readBirthDate || !setBirthDate) return;
    let current = true;
    void (async () => {
      const staged = await pending?.().catch(() => null);
      if (!current) return;
      let result = await readBirthDate();
      if (!current) return;
      if (!result.birthDate && staged && checkBirthDate(staged) === "adult") {
        try {
          result = await setBirthDate(staged);
        } catch (error) {
          if (!(error instanceof ApiProblemError && error.code === "BIRTH_DATE_SET")) throw error;
          if (!current) return;
          result = await readBirthDate();
        }
      }
      if (!current) return;
      setValue(result);
      if (staged && result.birthDate) await clearPending?.().catch(() => undefined);
    })().catch(() => undefined);
    return () => { current = false; };
  }, [active, pending, clearPending, readBirthDate, setBirthDate]);

  const reload = useCallback(async () => {
    const next = await readBirthDate?.();
    if (next) setValue(next);
  }, [readBirthDate]);
  const save = useCallback(async (date: string) => {
    if (!setBirthDate) return;
    const next = await setBirthDate(date);
    setValue(next);
    await clearPending?.().catch(() => undefined);
  }, [clearPending, setBirthDate]);
  return { value, reload, save };
}
