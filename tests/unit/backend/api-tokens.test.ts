import { bearerToken, generateToken, hashToken, TOKEN_PREFIX } from "@/server/api-tokens";

describe("API token helpers", () => {
  it("generates long random tokens with a recognisable prefix", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).toMatch(/^mst_[A-Za-z0-9_-]{43}$/);
    expect(a.startsWith(TOKEN_PREFIX)).toBe(true);
    expect(a).not.toBe(b);
  });

  it("hashes with SHA-256 (hex), deterministically", () => {
    expect(hashToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const t = generateToken();
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).not.toContain(t);
  });

  it("reads the bearer header: undefined = none, null = malformed", () => {
    const t = generateToken();
    expect(bearerToken(null)).toBeUndefined();
    expect(bearerToken("")).toBeUndefined();
    expect(bearerToken("Basic abc")).toBeUndefined();
    expect(bearerToken(`Bearer ${t}`)).toBe(t);
    expect(bearerToken(`bearer   ${t} `)).toBe(t);
    expect(bearerToken("Bearer")).toBeNull();
    expect(bearerToken("Bearer short")).toBeNull();
    expect(bearerToken(`Bearer ${t} extra`)).toBeNull();
    expect(bearerToken(`Bearer ${t}x`)).toBeNull();
  });
});
