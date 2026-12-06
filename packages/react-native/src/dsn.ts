export interface DsnParts {
  serverUrl: string;
  projectId: string;
}

// scheme://host[:port]/[path/]project_id — parsed without `URL`, whose getters
// (protocol, host, pathname) are not implemented in many React Native versions.
const DSN_RE = /^(https?):\/\/([^/?#\s]+)(\/[^?#\s]*)?(?:[?#].*)?$/i;

/**
 * Parse DSN: https://host[:port]/project_id
 */
export function parseDsn(dsn: string): DsnParts {
  const m = DSN_RE.exec(dsn.trim());
  if (!m) {
    throw new Error(`Invalid DSN format. Expected: https://xrayradar.com/your_project_id`);
  }
  const scheme = (m[1] ?? "").toLowerCase();
  const host = m[2] ?? "";
  const pathParts = (m[3] ?? "").replace(/^\/+|\/+$/g, "").split("/");
  const projectId = pathParts[pathParts.length - 1];
  if (!projectId) {
    throw new Error(`Missing project ID in DSN. Expected: https://xrayradar.com/your_project_id`);
  }
  return { serverUrl: `${scheme}://${host}`, projectId };
}
