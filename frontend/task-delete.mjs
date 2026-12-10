// A transport/server error can arrive after DELETE has already committed.
// Only a fresh, explicit 404 establishes that the task is gone.
export async function deleteTaskAndVerify(api, taskID) {
  try {
    return await api(`/api/v1/tasks/${taskID}`, { method: 'DELETE' });
  } catch (error) {
    if (error.status === 401 || error.status === 403) throw error;
    if (error.status && error.status < 500 && error.status !== 404) throw error;
    try {
      await api(`/api/v1/tasks/${taskID}`, { signal: new AbortController().signal });
    } catch (verificationError) {
      if (verificationError.status === 404) return { deleted: true };
    }
    throw error;
  }
}
