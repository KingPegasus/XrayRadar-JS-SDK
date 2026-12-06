import { describe, expect, it } from "vitest";
import { parseDsn } from "./dsn.js";

describe("parseDsn", () => {
  it("parses host, port and project id", () => {
    expect(parseDsn("https://xrayradar.com/42")).toEqual({ serverUrl: "https://xrayradar.com", projectId: "42" });
    expect(parseDsn("http://10.0.2.2:8001/abc/")).toEqual({ serverUrl: "http://10.0.2.2:8001", projectId: "abc" });
    expect(parseDsn(" HTTPS://Host/sub/path/7?x=1 ")).toEqual({ serverUrl: "https://Host", projectId: "7" });
  });

  it("rejects bad DSNs", () => {
    expect(() => parseDsn("not a dsn")).toThrow(/Invalid DSN/);
    expect(() => parseDsn("ftp://host/1")).toThrow(/Invalid DSN/);
    expect(() => parseDsn("https://host")).toThrow(/Missing project ID/);
    expect(() => parseDsn("https://host/")).toThrow(/Missing project ID/);
  });
});
