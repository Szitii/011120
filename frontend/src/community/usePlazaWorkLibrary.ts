import { useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { plazaWorkLibraryKey, readPlazaWorkLibrary, togglePlazaWork } from "./plazaWorkLibrary";

type WorkLibrary = { key: string; ids: ReadonlySet<string>; error?: boolean };

export function usePlazaWorkLibrary(ownerId?: string) {
  const key = ownerId ? plazaWorkLibraryKey(ownerId) : undefined;
  const [loaded, setLoaded] = useState<WorkLibrary>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const active = useRef(key);
  const pending = useRef(new Set<string>());
  active.current = key;

  useEffect(() => {
    if (!key) return;
    let live = true;
    void AsyncStorage.getItem(key).then(raw => {
      const ids = readPlazaWorkLibrary(raw);
      if (live) setLoaded({ key, ids });
    }).catch(() => {
      if (live) setLoaded({ key, ids: new Set(), error: true });
    });
    return () => { live = false; };
  }, [key, attempt]);

  const current = loaded?.key === key ? loaded : undefined;

  async function toggle(id: string): Promise<boolean> {
    if (!key || active.current !== key || !current || current.error || pending.current.has(key)) return false;
    pending.current.add(key);
    setSaving(true);
    try {
      const ids = togglePlazaWork(current.ids, id);
      await AsyncStorage.setItem(key, JSON.stringify([...ids]));
      if (active.current === key) setLoaded({ key, ids });
      return true;
    } catch {
      return false;
    } finally {
      pending.current.delete(key);
      setSaving(pending.current.size > 0);
    }
  }

  return { ids: current?.ids, error: current?.error, loading: !!key && !current, saving, toggle,
    retry: () => { setLoaded(undefined); setAttempt(value => value + 1); } };
}
