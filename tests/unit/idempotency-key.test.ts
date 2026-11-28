import { afterEach, describe, expect, it, vi } from "vitest";
import { createIdempotencyKey } from "@/lib/idempotency-key";
import { uuidSchema } from "@/validations/management";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Identifiants d’idempotence cryptographiques du navigateur", () => {
  it("préfère la méthode native et conserve son contexte Crypto", () => {
    const value = "344a286a-6d3c-46e1-9c08-685fef2ecbab";
    const getRandomValues = vi.fn();
    const source = { randomUUID: vi.fn(function (this: unknown) { expect(this).toBe(source); return value; }), getRandomValues };
    vi.stubGlobal("crypto", source);
    expect(createIdempotencyKey()).toBe(value);
    expect(source.randomUUID).toHaveBeenCalledOnce(); expect(getRandomValues).not.toHaveBeenCalled();
  });

  it.each([
    { fill: 0, expected: "00000000-0000-4000-8000-000000000000" },
    { fill: 255, expected: "ffffffff-ffff-4fff-bfff-ffffffffffff" },
  ])("utilise getRandomValues sans randomUUID et impose les bits UUIDv4 : $fill", ({ fill, expected }) => {
    const source = { getRandomValues: vi.fn(function (this: unknown, bytes: Uint8Array) { expect(this).toBe(source); expect(bytes.byteLength).toBe(16); return bytes.fill(fill); }) };
    vi.stubGlobal("crypto", source);
    const pseudoRandom = vi.spyOn(Math, "random").mockImplementation(() => { throw new Error("Interdit"); });
    expect(createIdempotencyKey()).toBe(expected);
    expect(uuidSchema.safeParse(expected).success).toBe(true);
    expect(pseudoRandom).not.toHaveBeenCalled();
  });

  it("conserve les octets aléatoires hors des bits de version et de variante", () => {
    vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => { bytes.set(Array.from({ length: 16 }, (_, index) => index)); return bytes; } });
    expect(createIdempotencyKey()).toBe("00010203-0405-4607-8809-0a0b0c0d0e0f");
  });

  it("demande de nouveaux octets à chaque nouvel identifiant sans réutiliser son tampon", () => {
    let invocation = 0;
    const getRandomValues = vi.fn((bytes: Uint8Array) => bytes.fill(++invocation));
    vi.stubGlobal("crypto", { getRandomValues });
    expect(createIdempotencyKey()).not.toBe(createIdempotencyKey());
    expect(getRandomValues).toHaveBeenCalledTimes(2);
    expect(getRandomValues.mock.calls[0][0]).not.toBe(getRandomValues.mock.calls[1][0]);
  });

  it("utilise encore le générateur cryptographique si la méthode native est bloquée", () => {
    vi.stubGlobal("crypto", { randomUUID: () => { throw new Error("Méthode bloquée"); }, getRandomValues: (bytes: Uint8Array) => bytes.fill(0) });
    expect(createIdempotencyKey()).toBe("00000000-0000-4000-8000-000000000000");
  });

  it.each([undefined, {}, { randomUUID: undefined, getRandomValues: undefined }])("refuse clairement un environnement sans générateur sécurisé %#", source => {
    vi.stubGlobal("crypto", source);
    expect(createIdempotencyKey).toThrow("Votre navigateur ne permet pas de générer un identifiant sécurisé.");
  });

  it("ne remplace pas un générateur cryptographique défaillant par Math.random", () => {
    vi.stubGlobal("crypto", { getRandomValues: () => { throw new Error("Source indisponible"); } });
    const pseudoRandom = vi.spyOn(Math, "random");
    expect(createIdempotencyKey).toThrow(/navigateur compatible/);
    expect(pseudoRandom).not.toHaveBeenCalled();
  });
});
