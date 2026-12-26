export interface ParsedMCPHeadersDraft {
  headers: Record<string, string>;
  invalidLines: string[];
  totalLines: number;
  validLines: number;
}

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

export const formatMCPHeadersDraft = (headers?: Record<string, string>): string =>
  Object.entries(headers || {})
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');

export const parseMCPHeadersDraft = (input: string): ParsedMCPHeadersDraft => {
  const headers: Record<string, string> = {};
  const invalidLines: string[] = [];
  let totalLines = 0;
  let validLines = 0;

  String(input || '')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .forEach((line) => {
      if (!line) {
        return;
      }
      totalLines += 1;
      const colonIdx = line.indexOf(':');
      const eqIdx = line.indexOf('=');
      let sepIdx = -1;
      if (colonIdx > 0 && (eqIdx <= 0 || colonIdx < eqIdx)) {
        sepIdx = colonIdx;
      } else if (eqIdx > 0) {
        sepIdx = eqIdx;
      }
      if (sepIdx <= 0) {
        invalidLines.push(line);
        return;
      }
      const key = line.slice(0, sepIdx).trim();
      if (!key || !HEADER_NAME_RE.test(key)) {
        invalidLines.push(line);
        return;
      }
      headers[key] = line.slice(sepIdx + 1).trim();
      validLines += 1;
    });

  return {
    headers,
    invalidLines,
    totalLines,
    validLines,
  };
};
