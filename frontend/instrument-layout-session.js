// The server owns the shared project layout and its edit permission. Render
// local gestures immediately, but serialize writes against the last saved version.
export function createInstrumentLayoutSession({defaults, initialCards, remember = () => {}, request, changed, report}) {
  let hasPreview = initialCards !== undefined;
  let saved = initialCards ?? defaults, cards = saved, version = -1, editable = false;
  let writing = false, disposed = false, readSequence = 0, pendingRead;
  const unsupported = new Error('无法读取项目卡片布局');

  function accept(result) {
    if (!Number.isSafeInteger(result?.version) || result.version < 0
        || !(result.cards === null || Array.isArray(result.cards)) || typeof result.can_edit !== 'boolean') {
      throw unsupported;
    }
    saved = result.cards ?? defaults;
    version = result.version;
    editable = result.can_edit;
    hasPreview = true;
    remember(result.cards);
  }

  async function refresh() {
    if (disposed || writing || pendingRead) return pendingRead;
    const sequence = ++readSequence;
    pendingRead = (async () => {
      try {
        const result = await request();
        if (disposed || sequence !== readSequence) return;
        accept(result);
        cards = saved;
        changed();
      } catch (error) {
        if (disposed || sequence !== readSequence) return;
        editable = false;
        if ([401, 403].includes(error.status)) {
          hasPreview = false;
          cards = saved = defaults;
          remember(undefined);
        } else if (error === unsupported || [404, 405].includes(error.status)) {
          // Servers predating shared layouts still serve the original dashboard.
          hasPreview = true;
          cards = saved = defaults;
          remember(undefined);
        }
        changed(error);
      } finally {
        if (sequence === readSequence) pendingRead = undefined;
      }
    })();
    return pendingRead;
  }

  async function save(next) {
    if (disposed || !editable) return;
    cards = next;
    changed();
    if (writing) return;
    writing = true;
    ++readSequence;
    pendingRead = undefined;
    try {
      // Finish gestures already accepted before a project switch. The request
      // remains bound to that project and checks the initiating login.
      while (editable) {
        const submitted = cards;
        accept(await request({method:'PUT', body:{expected_version:version, cards:submitted}}));
        if (cards === submitted || !editable) {
          cards = saved;
          if (!disposed) changed();
          break;
        }
      }
    } catch (error) {
      if (disposed) return;
      editable = false;
      cards = saved;
      changed();
      report(error.status === 409 ? '其他人已修改仪表台，正在读取最新布局。'
        : error.status === 403 ? '你已没有调整此项目卡片的权限。' : '卡片布局保存失败，正在重新读取。');
      writing = false;
      await refresh();
    } finally {
      writing = false;
    }
  }

  return {
    get cards() { return cards; },
    get hasPreview() { return hasPreview; },
    get canEdit() { return editable && !disposed; },
    refresh, save,
    dispose() { disposed = true; }
  };
}
