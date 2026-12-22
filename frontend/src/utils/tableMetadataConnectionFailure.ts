import { hasLocalizedSqlTimeoutKeyword } from './sqlErrorSemantics';

const CONNECTION_FAILURE_PATTERNS: readonly RegExp[] = [
  /\bi\/o timeout\b/i,
  /\bconnection timed out\b/i,
  /\bconnect timeout\b/i,
  /\bcontext deadline exceeded\b/i,
  /\bdeadline exceeded\b/i,
  /\btimed out\b/i,
  /\btimeout\b/i,
  /\bcontext cancel(?:ed|led)\b/i,
  /\bquery cancel(?:ed|led)\b/i,
  /\bin cooldown\b/i,
  /正在冷却中/,
  /正在冷卻中/,
  /クールダウン中/,
  /\babkühlphase\b/i,
  /на охлаждении/i,
  /\bdial tcp\b/i,
  /\bdial unix\b/i,
  /\bconnection refused\b/i,
  /\bconnectex\b/i,
  /\beconnrefused\b/i,
  /\bno route to host\b/i,
  /\bnetwork is unreachable\b/i,
  /\bhost is down\b/i,
  /\bno such host\b/i,
  /\bconnection reset\b/i,
  /\bbroken pipe\b/i,
  /\bunexpected eof\b/i,
  /\bserver has gone away\b/i,
  /\bdriver:\s*bad connection\b/i,
  /\binvalid connection\b/i,
  /\btoo many connections\b/i,
  /\bmax_user_connections\b/i,
  /\bconnection not open\b/i,
  /连接建立后验证失败/,
  /連線建立後驗證失敗/,
  /连接打开失败/,
  /连接未打开/,
  /连接已关闭/,
  /连接已释放/,
  /\bssh(?:[:\s]|$)/i,
  /ssh隧道|ssh 隧道/i,
  /\bproxy (?:connect|tunnel|dial)\b/i,
  /代理转发|代理连接|http隧道|http 隧道/i,
  /\bhttp tunnel\b/i,
  /\btls handshake\b/i,
  /\bx509:/i,
  /\berror\s+1045\b/i,
  /\berror\s+1049\b/i,
  /\b28p01\b/i,
  /\bpassword authentication failed\b/i,
  /\bauthentication failed\b/i,
  /\bunknown database\b/i,
  /\baccess denied for user\b.*\busing password\b/i,
  /\bsecret store\b/i,
  /系统密文存储|系統密文儲存/,
  /\bdriver maintenance\b/i,
  /正在重新安装|正在重新安裝/,
  /纯 go 驱动未启用|純 go 驅動未啟用/i,
];

// 判断元数据失败是否由建连/超时/冷却/隧道/认证/取消导致。
// 表级权限不足（如无法读 information_schema）或驱动不支持元数据查询不应命中，
// 以便继续回退到全列定位并加载表数据。
export const isTableMetadataConnectionFailure = (messageText: unknown): boolean => {
  const raw = String(messageText || '').trim();
  if (!raw) return false;
  if (hasLocalizedSqlTimeoutKeyword(raw)) return true;
  return CONNECTION_FAILURE_PATTERNS.some((pattern) => pattern.test(raw));
};
