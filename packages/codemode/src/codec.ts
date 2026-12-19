/**
 * Host-side value codec.
 *
 * Two layers share the binary encoding (a tagged base64 envelope):
 *
 * - **Transport** (`stringifyForCodemode`/`parseForCodemode`): used for the
 *   host↔sandbox tool-call boundary. Must stay in lockstep with the sandbox's
 *   own codec (`SANDBOX_CODEC` in executor.ts).
 * - **Storage** (`stringifyForStorage`/`parseForStorage`): used by the
 *   CodemodeRuntime facet to persist args/results in SQLite. Builds on the
 *   transport encoding and additionally round-trips `bigint` (which plain
 *   `JSON.stringify` rejects). The bigint tag is storage-only — it never
 *   crosses into the sandbox.
 */

export const BINARY_TAG = "__codemode_binary_v1__";
const BIGINT_TAG = "__codemode_bigint_v1__";

type BinaryTag =
  | "Uint8Array"
  | "ArrayBuffer"
  | "Int8Array"
  | "Uint8ClampedArray"
  | "Int16Array"
  | "Uint16Array"
  | "Int32Array"
  | "Uint32Array"
  | "Float32Array"
  | "Float64Array"
  | "BigInt64Array"
  | "BigUint64Array"
  | "DataView"
  // Legacy tag emitted for all non-Uint8Array views before they were encoded
  // with their concrete constructor name. Still decoded as Uint8Array.
  | "ArrayBufferView";

type EncodedBinary = {
  [BINARY_TAG]: BinaryTag;
  data: string;
};

type BinaryViewFactory = (buffer: ArrayBufferLike) => ArrayBufferView;

const VIEW_FACTORIES: Partial<Record<BinaryTag, BinaryViewFactory>> = {
  Int8Array: (buffer) => new Int8Array(buffer),
  Uint8ClampedArray: (buffer) => new Uint8ClampedArray(buffer),
  Int16Array: (buffer) => new Int16Array(buffer),
  Uint16Array: (buffer) => new Uint16Array(buffer),
  Int32Array: (buffer) => new Int32Array(buffer),
  Uint32Array: (buffer) => new Uint32Array(buffer),
  Float32Array: (buffer) => new Float32Array(buffer),
  Float64Array: (buffer) => new Float64Array(buffer),
  BigInt64Array: (buffer) => new BigInt64Array(buffer),
  BigUint64Array: (buffer) => new BigUint64Array(buffer),
  DataView: (buffer) => new DataView(buffer)
};

function hasFactory(tag: string): tag is BinaryTag {
  return Object.prototype.hasOwnProperty.call(VIEW_FACTORIES, tag);
}

function binaryViewTag(value: ArrayBufferView): string {
  return Object.prototype.toString.call(value).slice(8, -1);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength))
    );
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeCodemodeValue(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return { [BINARY_TAG]: "Uint8Array", data: bytesToBase64(value) };
  }
  if (value instanceof ArrayBuffer) {
    return {
      [BINARY_TAG]: "ArrayBuffer",
      data: bytesToBase64(new Uint8Array(value))
    };
  }
  if (ArrayBuffer.isView(value)) {
    const tag = binaryViewTag(value);
    if (!hasFactory(tag)) {
      throw new TypeError(`Unsupported binary view type: ${tag}`);
    }
    return {
      [BINARY_TAG]: tag,
      data: bytesToBase64(
        new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      )
    };
  }
  return value;
}

export function decodeCodemodeValue(value: unknown): unknown {
  if (!value || typeof value !== "object" || !(BINARY_TAG in value)) {
    return value;
  }
  const encoded = value as EncodedBinary;
  const tag = encoded[BINARY_TAG];
  if (
    typeof encoded.data !== "string" ||
    typeof tag !== "string" ||
    (tag !== "ArrayBuffer" &&
      tag !== "Uint8Array" &&
      tag !== "ArrayBufferView" &&
      !hasFactory(tag))
  ) {
    return value;
  }
  const bytes = base64ToBytes(encoded.data);
  if (tag === "ArrayBuffer") {
    return bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    );
  }
  if (tag === "Uint8Array" || tag === "ArrayBufferView") {
    return bytes;
  }
  return VIEW_FACTORIES[tag]!(bytes.buffer);
}

export function stringifyForCodemode(value: unknown): string {
  return JSON.stringify(value, (_key, nested) => encodeCodemodeValue(nested));
}

export function parseForCodemode(json: string): unknown {
  return JSON.parse(json, (_key, nested) => decodeCodemodeValue(nested));
}

// ---------------------------------------------------------------------------
// Storage codec — binary + bigint, for the runtime's SQLite columns.
// ---------------------------------------------------------------------------

/**
 * Serialize a value for durable storage. Returns `undefined` when the value is
 * `undefined` (callers store SQL NULL — distinguishing "no value" from a
 * recorded `null`, which serializes to the string `"null"`).
 *
 * Throws on values JSON cannot represent even with the codec (e.g. cycles):
 * a durable replay log cannot faithfully store such a value, and silently
 * storing an approximation would corrupt replay.
 */
export function stringifyForStorage(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  return JSON.stringify(value, (_key, nested) => {
    if (typeof nested === "bigint") {
      return { [BIGINT_TAG]: nested.toString() };
    }
    return encodeCodemodeValue(nested);
  });
}

export function parseForStorage(json: string | null): unknown {
  if (json === null) return undefined;
  return JSON.parse(json, (_key, nested) => {
    if (
      nested &&
      typeof nested === "object" &&
      BIGINT_TAG in nested &&
      typeof (nested as Record<string, unknown>)[BIGINT_TAG] === "string"
    ) {
      return BigInt((nested as Record<string, string>)[BIGINT_TAG]);
    }
    return decodeCodemodeValue(nested);
  });
}
