function isLocalHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return host === "localhost" || host.endsWith(".localhost") || /^127\./.test(host)
    || host === "[::1]" || host === "[::]" || host === "0.0.0.0";
}

export function enterpriseInvitationURL(origin, result, askAddress) {
  let base = new URL(origin);
  if (isLocalHost(base.hostname)) {
    const candidates = [...new Set(result.lan_hosts || [])].map(host => {
      const candidate = new URL(origin);
      candidate.hostname = host;
      return candidate.origin;
    });
    if (candidates.length === 1) {
      base = new URL(candidates[0]);
    } else {
      const value = askAddress("请输入受邀用户能访问的系统地址（局域网 IP 和端口）。localhost 仅本机可用：", candidates[0] || "");
      if (value === null) return null;
      try { base = new URL(value.trim()); } catch { throw new Error("请输入完整系统地址，例如 http://192.168.1.10:8080"); }
    }
  }
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || isLocalHost(base.hostname)) {
    throw new Error("请使用受邀用户能访问的系统地址，不能使用 localhost 或本机回环地址");
  }
  if (!result.token) throw new Error("未获取到邀请链接，请重试");
  const url = new URL("/join-enterprise.html", base.origin);
  url.hash = result.token;
  return url.href;
}
