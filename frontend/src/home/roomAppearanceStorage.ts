export type RoomAppearanceRecord = { layout: string | null; artwork: string | null };
type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
};

export function createRoomAppearanceStorage(storage: Storage) {
  const writes = new Map<string, Promise<void>>();
  const keyFor = (prefix: string) => prefix + ":appearance";
  async function read(prefix: string): Promise<RoomAppearanceRecord> {
    const combined = await storage.getItem(keyFor(prefix));
    if (combined === null) {
      const [layout, artwork] = await Promise.all([
        storage.getItem(prefix + ":layout"), storage.getItem(prefix + ":local-art"),
      ]);
      return { layout, artwork };
    }
    const record = JSON.parse(combined);
    if (record?.version !== 1 || (record.layout !== null && typeof record.layout !== "string")
      || (record.artwork !== null && typeof record.artwork !== "string")) {
      throw new Error("Invalid room appearance record");
    }
    return { layout: record.layout, artwork: record.artwork };
  }

  function save(prefix: string, patch: Partial<RoomAppearanceRecord>) {
    const previous = writes.get(prefix) ?? Promise.resolve();
    const write = previous.catch(() => undefined).then(async () => {
      const record = await read(prefix);
      await storage.setItem(keyFor(prefix), JSON.stringify({ version: 1, ...record, ...patch }));
    });
    writes.set(prefix, write);
    const clear = () => { if (writes.get(prefix) === write) writes.delete(prefix); };
    void write.then(clear, clear);
    return write;
  }

  return { read, save };
}
