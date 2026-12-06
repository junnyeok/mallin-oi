export function createCalendarDeletionQueue({ getKey = (todo) => todo.id, onChange }) {
  const pending = new Set();

  function has(todo) {
    return pending.has(getKey(todo));
  }

  function visibleStore(store) {
    if (!pending.size) return store;

    const visible = {};
    for (const [dateKey, todos] of Object.entries(store)) {
      const remaining = todos.filter((todo) => !has(todo));
      if (remaining.length) visible[dateKey] = remaining;
    }
    return visible;
  }

  async function finish(key, { request, commit, onError }) {
    try {
      await request();
    } catch (error) {
      pending.delete(key);
      onChange();
      onError(error);
      return;
    }

    pending.delete(key);
    commit();
    onChange();
  }

  function start(todo, operation) {
    const key = getKey(todo);
    if (!key || pending.has(key)) return false;

    pending.add(key);
    try {
      onChange();
    } catch (error) {
      pending.delete(key);
      throw error;
    }
    void finish(key, operation);
    return true;
  }

  return { has, visibleStore, start };
}
