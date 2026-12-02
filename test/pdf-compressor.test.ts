import { describe, it, expect } from "vitest";
import { analyzePdfForCompression, compressPdf, formatBytesToMb } from "../src/lib/engine/pdf-compressor";
import { generatePdf } from "../src/lib/engine/pdf-generator";
import { DEFAULT_TEMPLATES } from "../src/lib/templates";
import { PDFDocument } from "pdf-lib";

describe("Smart PDF Compressor Engine", () => {
  it("analyzes PDF size in MB, page count, embedded images, and recommends a best-quality target size", async () => {
    const { template, sampleData } = DEFAULT_TEMPLATES["city-bank-statement"];
    const pdfBytes = await generatePdf(template, sampleData);

    const analysis = await analyzePdfForCompression(pdfBytes);
    expect(analysis.originalSizeBytes).toBe(pdfBytes.byteLength);
    expect(analysis.pageCount).toBe(6);
    expect(analysis.embeddedImageCount).toBeGreaterThan(0);
    expect(analysis.recommendedTargetBytes).toBeGreaterThan(0);
    expect(analysis.recommendedTargetBytes).toBeLessThanOrEqual(analysis.originalSizeBytes);
    expect(formatBytesToMb(2 * 1024 * 1024)).toBe("2.00 MB");
  });

  it("compresses PDF without ever increasing file size and produces a valid readable PDF", async () => {
    const { template, sampleData } = DEFAULT_TEMPLATES["city-bank-statement"];
    const pdfBytes = await generatePdf(template, sampleData);

    const res = await compressPdf(pdfBytes, { preset: "recommended" });
    expect(res.compressedSizeBytes).toBeLessThanOrEqual(res.originalSizeBytes);
    expect(res.pageCount).toBe(6);

    const reloaded = await PDFDocument.load(res.bytes);
    expect(reloaded.getPageCount()).toBe(6);
  });
});
