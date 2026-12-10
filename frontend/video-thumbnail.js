// Decode a local, authenticated download. Never autoplay or retain the video URL.
export function createVideoThumbnail(blob, { timeoutMs = 10000 } = {}) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const source = URL.createObjectURL(blob);
    let settled = false;
    let capturing = false;
    const finish = (thumbnail, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.onloadeddata = video.onseeked = video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(source);
      if (error) reject(error);
      else resolve(thumbnail);
    };
    const capture = () => {
      if (settled || capturing) return;
      capturing = true;
      try {
        if (!video.videoWidth || !video.videoHeight) throw new Error('视频没有可用画面');
        const scale = Math.min(1, 320 / video.videoWidth, 192 / video.videoHeight);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('无法生成视频封面');
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(thumbnail => thumbnail
          ? finish(thumbnail)
          : finish(null, new Error('无法生成视频封面')), 'image/webp', 0.8);
      } catch (error) { finish(null, error); }
    };
    const timer = setTimeout(() => finish(null, new Error('视频封面加载超时')), timeoutMs);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onerror = () => finish(null, new Error('浏览器无法读取此视频的封面'));
    video.onloadeddata = () => {
      video.onloadeddata = null;
      // Skip a possible black opening frame, while supporting very short clips.
      const time = Number.isFinite(video.duration) ? Math.min(1, video.duration / 2) : 0.1;
      if (time > 0) {
        // The seek event can precede presentation of the decoded frame.
        video.onseeked = () => requestAnimationFrame(capture);
        video.currentTime = time;
      } else requestAnimationFrame(capture);
    };
    video.src = source;
  });
}
