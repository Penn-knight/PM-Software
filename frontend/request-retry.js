const transientStatuses = new Set([408, 429, 502, 503, 504]);

// Retry reads only. Writes may already have committed even when their response was lost.
export async function retryRead(request, { method = 'GET', signal, isCurrent = () => true,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted || !isCurrent()) throw new DOMException('请求已取消', 'AbortError');
    try { return await request(); }
    catch (error) {
      const transient = transientStatuses.has(error.status) || (error instanceof TypeError && error.status == null);
      if (method.toUpperCase() !== 'GET' || attempt >= 2 || !transient || signal?.aborted || !isCurrent()) throw error;
      await sleep(attempt === 0 ? 400 : 1000);
    }
  }
}
