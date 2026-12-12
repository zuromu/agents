import { describe, expect, it } from "vitest";
import { Streams } from "../../streams";
import { withCapabilityHarness } from "../shared/capability-harness";

/**
 * A live reader re-polls the block it is tailing on every flush. The block is
 * append-only, so the second poll of a block must not re-read and re-parse the
 * part it already delivered: a reader over a 256 KB block would otherwise pay
 * for the whole block once per flush, which is quadratic in the block size.
 */
describe("Streams.readBatches live tail", () => {
  it("parses only the new part of a growing block on each poll", async () => {
    await withCapabilityHarness(async ({ install }) => {
      const { lifecycle, capability: streams } = install(new Streams());
      await lifecycle.start();
      const writer = await streams.open("growing");

      const originalParse = JSON.parse;
      let parsedBlockChars = 0;
      JSON.parse = ((text: string, reviver?: unknown) => {
        // Block bodies are read as `[<chunk>,<chunk>,...]`.
        if (typeof text === "string" && text.startsWith("[")) {
          parsedBlockChars += text.length;
        }
        return originalParse(text, reviver as never);
      }) as typeof JSON.parse;

      const chunk = "x".repeat(100);
      const perFlush = 10;
      const flushes = 40;
      // One chunk's JSON text plus its separating comma.
      const chunkChars = JSON.stringify(chunk).length + 1;

      try {
        const reader = streams.readBatches("growing", { batchSize: 1000 });
        for (let flush = 0; flush < flushes; flush++) {
          for (let i = 0; i < perFlush; i++) writer.append(chunk);
          const batch = await reader.next();
          expect(batch.done).toBe(false);
          expect(batch.value).toHaveLength(perFlush);
          expect(batch.value[0].chunk).toBe(chunk);
        }
        await reader.return(undefined);
      } finally {
        JSON.parse = originalParse;
      }

      const written = flushes * perFlush * chunkChars;
      // Linear reads parse each written chunk about once. Re-reading the whole
      // block per flush parses ~flushes / 2 times that.
      expect(parsedBlockChars).toBeLessThan(written * 3);
    });
  });
});
