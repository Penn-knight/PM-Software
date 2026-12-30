// Preserve existing project layouts. Projects with no cards need a usable
// default now that cards can no longer be added from the dashboard.
export function createInstrumentLayoutSession({defaults, initialCards, remember = () => {}, request, changed}) {
  const visibleCards = saved => saved?.length ? saved : defaults;
  let hasPreview = initialCards !== undefined;
  let cards = visibleCards(initialCards);
  let disposed = false, pendingRead;
  const unsupported = new Error('无法读取项目卡片布局');

  async function read() {
    try {
      const result = await request();
      if (disposed) return;
      if (!Number.isSafeInteger(result?.version) || result.version < 0
          || !(result.cards === null || Array.isArray(result.cards))) {
        throw unsupported;
      }
      cards = visibleCards(result.cards);
      hasPreview = true;
      remember(result.cards);
    } catch (error) {
      if (disposed) return;
      if ([401, 403].includes(error.status)) {
        hasPreview = false;
        cards = defaults;
        remember(undefined);
      } else if (error === unsupported || [404, 405].includes(error.status)) {
        // Servers predating shared layouts still serve the original dashboard.
        hasPreview = true;
        cards = defaults;
        remember(undefined);
      }
      changed(error);
      return;
    }
    changed();
  }

  return {
    get cards() { return cards; },
    get hasPreview() { return hasPreview; },
    refresh() {
      if (disposed) return;
      pendingRead ??= read().finally(() => { pendingRead = undefined; });
      return pendingRead;
    },
    dispose() { disposed = true; }
  };
}
