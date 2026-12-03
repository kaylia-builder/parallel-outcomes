// Serialize native writes so a slower earlier write cannot overwrite a newer trade.
export function createPersistence(adapter) {
  let tail = Promise.resolve();
  return {
    get: key => adapter.get(key),
    set(key, value) {
      const result = tail.catch(() => {}).then(() => adapter.set(key, value));
      tail = result;
      return result;
    }
  };
}
