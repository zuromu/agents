import { describe, expect, it } from "vitest";
import {
  parseForCodemode,
  parseForStorage,
  stringifyForCodemode,
  stringifyForStorage
} from "../codec";

describe("transport codec", () => {
  it("round-trips binary values", () => {
    const value = {
      bytes: new Uint8Array([1, 2, 255]),
      nested: [{ buf: new Uint8Array([7]).buffer }]
    };
    const decoded = parseForCodemode(stringifyForCodemode(value)) as {
      bytes: Uint8Array;
      nested: [{ buf: ArrayBuffer }];
    };
    expect(decoded.bytes).toBeInstanceOf(Uint8Array);
    expect([...decoded.bytes]).toEqual([1, 2, 255]);
    expect(decoded.nested[0].buf).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(decoded.nested[0].buf)]).toEqual([7]);
  });

  it("round-trips typed arrays and DataView with their concrete type", () => {
    const value = {
      int8: new Int8Array([-1, 2]),
      uint8Clamped: new Uint8ClampedArray([0, 128, 255]),
      int16: new Int16Array([-300, 400]),
      uint16: new Uint16Array([500, 600]),
      int32: new Int32Array([1, -2, 3]),
      uint32: new Uint32Array([4, 5, 6]),
      float32: new Float32Array([1.5, -2.25]),
      float64: new Float64Array([1.5, -2.25]),
      bigInt64: new BigInt64Array([1n, -2n]),
      bigUint64: new BigUint64Array([3n, 4n]),
      dataView: new DataView(new Uint8Array([9, 8, 7, 6]).buffer, 1, 2)
    };
    const decoded = parseForCodemode(stringifyForCodemode(value)) as {
      [K in keyof typeof value]: unknown;
    };
    expect(decoded.int8).toBeInstanceOf(Int8Array);
    expect(Array.from(decoded.int8 as Int8Array)).toEqual([-1, 2]);
    expect(decoded.uint8Clamped).toBeInstanceOf(Uint8ClampedArray);
    expect(Array.from(decoded.uint8Clamped as Uint8ClampedArray)).toEqual([
      0, 128, 255
    ]);
    expect(decoded.int16).toBeInstanceOf(Int16Array);
    expect(Array.from(decoded.int16 as Int16Array)).toEqual([-300, 400]);
    expect(decoded.uint16).toBeInstanceOf(Uint16Array);
    expect(Array.from(decoded.uint16 as Uint16Array)).toEqual([500, 600]);
    expect(decoded.int32).toBeInstanceOf(Int32Array);
    expect(Array.from(decoded.int32 as Int32Array)).toEqual([1, -2, 3]);
    expect(decoded.uint32).toBeInstanceOf(Uint32Array);
    expect(Array.from(decoded.uint32 as Uint32Array)).toEqual([4, 5, 6]);
    expect(decoded.float32).toBeInstanceOf(Float32Array);
    expect(Array.from(decoded.float32 as Float32Array)).toEqual([1.5, -2.25]);
    expect(decoded.float64).toBeInstanceOf(Float64Array);
    expect(Array.from(decoded.float64 as Float64Array)).toEqual([1.5, -2.25]);
    expect(decoded.bigInt64).toBeInstanceOf(BigInt64Array);
    expect(Array.from(decoded.bigInt64 as BigInt64Array)).toEqual([1n, -2n]);
    expect(decoded.bigUint64).toBeInstanceOf(BigUint64Array);
    expect(Array.from(decoded.bigUint64 as BigUint64Array)).toEqual([3n, 4n]);
    expect(decoded.dataView).toBeInstanceOf(DataView);
    const dataView = decoded.dataView as DataView;
    expect(dataView.byteLength).toBe(2);
    expect(dataView.getUint8(0)).toBe(8);
    expect(dataView.getUint8(1)).toBe(7);
  });

  it("does not decode plain objects that only carry the binary tag key", () => {
    const value = {
      other: { __codemode_binary_v1__: "not-a-binary-tag", data: "AQID" },
      legacy: { __codemode_binary_v1__: "toString", data: "AQID" }
    };
    expect(parseForCodemode(stringifyForCodemode(value))).toEqual(value);
  });

  it("still decodes the legacy ArrayBufferView tag as Uint8Array", () => {
    const legacy = JSON.stringify({
      __codemode_binary_v1__: "ArrayBufferView",
      data: "AQID"
    });
    const decoded = parseForCodemode(legacy) as Uint8Array;
    expect(decoded).toBeInstanceOf(Uint8Array);
    expect([...decoded]).toEqual([1, 2, 3]);
  });
});

describe("storage codec", () => {
  it("round-trips binary and bigint values", () => {
    const value = {
      big: 123456789012345678901234567890n,
      bytes: new Uint8Array([0, 128, 255]),
      plain: { a: 1, b: "two", c: null }
    };
    const stored = stringifyForStorage(value);
    expect(typeof stored).toBe("string");
    const decoded = parseForStorage(stored as string) as typeof value;
    expect(decoded.big).toBe(123456789012345678901234567890n);
    expect([...decoded.bytes]).toEqual([0, 128, 255]);
    expect(decoded.plain).toEqual({ a: 1, b: "two", c: null });
  });

  it("distinguishes undefined (no value) from a recorded null", () => {
    expect(stringifyForStorage(undefined)).toBeUndefined();
    expect(stringifyForStorage(null)).toBe("null");
    expect(parseForStorage(null)).toBeUndefined();
    expect(parseForStorage("null")).toBeNull();
  });

  it("throws on values a durable log cannot represent (cycles)", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => stringifyForStorage(cyclic)).toThrow();
  });
});
