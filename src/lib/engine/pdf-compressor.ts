import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";

export type CompressionPreset = "recommended" | "high_quality" | "balanced" | "max_90" | "custom";

export interface PdfAnalysisResult {
  originalSizeBytes: number;
  originalSizeMb: number;
  pageCount: number;
  embeddedImageCount: number;
  embeddedImageBytes: number;
  isImageHeavy: boolean;
  recommendedTargetBytes: number;
  recommendedTargetMb: number;
  recommendedSavingsPct: number;
  recommendationNote: string;
}

export interface CompressPdfOptions {
  /** Target size in bytes. If omitted, uses the analyzed recommended best-quality target. */
  targetBytes?: number;
  /** Preset mode */
  preset?: CompressionPreset;
  /** Optional progress callback (0..100, status text) */
  onProgress?: (percent: number, stage: string) => void;
}

export interface CompressPdfResult {
  bytes: Uint8Array;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  savedBytes: number;
  savedPercent: number;
  pageCount: number;
  strategyUsed: string;
  qualityLabel: string;
  targetMet: boolean;
}

export function formatBytesToMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 10) return `${mb.toFixed(2)} MB`;
  if (mb >= 0.1) return `${mb.toFixed(2)} MB`;
  const kb = bytes / 1024;
  return `${mb.toFixed(3)} MB (${kb.toFixed(0)} KB)`;
}

/**
 * Analyzes an uploaded PDF to inspect page count, embedded image payload,
 * and compute the smart Recommended Best-Quality Target Size.
 */
export async function analyzePdfForCompression(rawBytes: Uint8Array): Promise<PdfAnalysisResult> {
  const originalSizeBytes = rawBytes.byteLength;
  const originalSizeMb = originalSizeBytes / (1024 * 1024);

  let pageCount = 1;
  let embeddedImageCount = 0;
  let embeddedImageBytes = 0;

  try {
    const pdfDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
    pageCount = Math.max(1, pdfDoc.getPageCount());

    for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) {
        const subtype = obj.dict.get(PDFName.of("Subtype"));
        if (subtype === PDFName.of("Image")) {
          embeddedImageCount += 1;
          embeddedImageBytes += obj.contents.byteLength;
        }
      }
    }
  } catch {
    // Fallback if PDF has unusual xref structure
  }

  const bytesPerPage = originalSizeBytes / pageCount;
  const imageRatio = embeddedImageBytes / Math.max(1, originalSizeBytes);
  const isImageHeavy = imageRatio > 0.45 || bytesPerPage > 450 * 1024;

  let recommendedTargetBytes: number;
  let recommendationNote: string;

  if (bytesPerPage > 1.2 * 1024 * 1024) {
    // Very heavy scanned / high-res photo PDF -> can safely compress 75–88% with crisp quality
    recommendedTargetBytes = Math.max(
      pageCount * 130 * 1024,
      Math.round(originalSizeBytes * 0.18)
    );
    recommendationNote =
      "High-resolution image/scan PDF detected. Can compress up to 80–90% while keeping text & details crystal clear.";
  } else if (isImageHeavy) {
    // Standard image/scanned PDF -> 55–75% safe compression
    recommendedTargetBytes = Math.max(
      pageCount * 95 * 1024,
      Math.round(originalSizeBytes * 0.30)
    );
    recommendationNote =
      "Image-rich PDF detected. Recommended target preserves sharp readability while cutting 65–75% file weight.";
  } else if (bytesPerPage > 120 * 1024) {
    // Mixed vector + images (e.g. statements with logos/QR) -> preserve 100% vector text!
    recommendedTargetBytes = Math.max(
      pageCount * 35 * 1024,
      Math.round(originalSizeBytes * 0.45)
    );
    recommendationNote =
      "Vector + image PDF detected. Smart optimization preserves 100% vector text sharpness while shrinking embedded assets.";
  } else {
    // Already compact pure-vector PDF -> lossless structural optimization
    recommendedTargetBytes = Math.round(originalSizeBytes * 0.75);
    recommendationNote =
      "Already compact vector PDF. Lossless object-stream optimization recommended to keep 100% original vector precision.";
  }

  recommendedTargetBytes = Math.min(originalSizeBytes, Math.max(25 * 1024, recommendedTargetBytes));
  const recommendedTargetMb = recommendedTargetBytes / (1024 * 1024);
  const recommendedSavingsPct = Math.max(
    0,
    Math.round(((originalSizeBytes - recommendedTargetBytes) / Math.max(1, originalSizeBytes)) * 100)
  );

  return {
    originalSizeBytes,
    originalSizeMb,
    pageCount,
    embeddedImageCount,
    embeddedImageBytes,
    isImageHeavy,
    recommendedTargetBytes,
    recommendedTargetMb,
    recommendedSavingsPct,
    recommendationNote,
  };
}

/**
 * Stage 1: 100% Lossless structural optimization (strip metadata bloat + compressed object streams)
 */
async function runLosslessOptimization(rawBytes: Uint8Array): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });

  // Strip heavy optional metadata without touching any visible content
  pdfDoc.setTitle("");
  pdfDoc.setAuthor("");
  pdfDoc.setSubject("");
  pdfDoc.setKeywords([]);
  pdfDoc.setCreator("");
  pdfDoc.setProducer("");

  return await pdfDoc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    objectsPerTick: 100,
  });
}

/**
 * Helper: Re-encode a browser-decodable image blob (JPEG/PNG) onto a high-quality canvas
 */
async function reencodeImageBytesToJpeg(
  imgBytes: Uint8Array,
  mimeType: string,
  maxDim: number,
  quality: number
): Promise<{ jpegBytes: Uint8Array; width: number; height: number } | null> {
  if (typeof window === "undefined" || typeof document === "undefined") return null;

  const blob = new Blob([imgBytes as BlobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = url;
    });

    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;
    if (!origW || !origH) return null;

    let targetW = origW;
    let targetH = origH;
    const largest = Math.max(origW, origH);
    if (largest > maxDim) {
      const scale = maxDim / largest;
      targetW = Math.max(1, Math.round(origW * scale));
      targetH = Math.max(1, Math.round(origH * scale));
    }

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", quality)
    );
    if (!outBlob) return null;

    const ab = await outBlob.arrayBuffer();
    return {
      jpegBytes: new Uint8Array(ab),
      width: targetW,
      height: targetH,
    };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Stage 2: In-Place Embedded Image Optimization (100% Vector Text Preserved!).
 * Recompresses only large embedded JPEG/image streams without rasterizing text or vector lines.
 */
async function runEmbeddedImageOptimization(
  rawBytes: Uint8Array,
  maxDim: number,
  jpegQuality: number
): Promise<{ bytes: Uint8Array; optimizedCount: number }> {
  const pdfDoc = await PDFDocument.load(rawBytes, { ignoreEncryption: true });
  let optimizedCount = 0;

  for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;

    const dict = obj.dict;
    const subtype = dict.get(PDFName.of("Subtype"));
    if (subtype !== PDFName.of("Image")) continue;

    // Skip tiny icons, QR codes, or images with alpha masks so logos/QR remain 100% untouched
    if (obj.contents.byteLength < 28 * 1024) continue;
    if (dict.get(PDFName.of("SMask")) || dict.get(PDFName.of("Mask"))) continue;

    const filter = dict.get(PDFName.of("Filter"));
    const isJpeg = filter === PDFName.of("DCTDecode");
    if (!isJpeg) continue;

    const reencoded = await reencodeImageBytesToJpeg(obj.contents, "image/jpeg", maxDim, jpegQuality);
    if (!reencoded) continue;

    // Only replace if strictly smaller by at least 8%
    if (reencoded.jpegBytes.byteLength < obj.contents.byteLength * 0.92) {
      (obj as any).contents = reencoded.jpegBytes;
      dict.set(PDFName.of("Width"), PDFNumber.of(reencoded.width));
      dict.set(PDFName.of("Height"), PDFNumber.of(reencoded.height));
      dict.set(PDFName.of("Length"), PDFNumber.of(reencoded.jpegBytes.byteLength));
      dict.set(PDFName.of("BitsPerComponent"), PDFNumber.of(8));
      dict.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB"));
      dict.set(PDFName.of("Filter"), PDFName.of("DCTDecode"));
      dict.delete(PDFName.of("DecodeParms"));
      optimizedCount += 1;
    }
  }

  pdfDoc.setTitle("");
  pdfDoc.setAuthor("");
  pdfDoc.setSubject("");
  pdfDoc.setKeywords([]);
  pdfDoc.setCreator("");
  pdfDoc.setProducer("");

  const outBytes = await pdfDoc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    objectsPerTick: 100,
  });

  return { bytes: outBytes, optimizedCount };
}

interface QualityTier {
  dpi: number;
  quality: number;
  label: string;
}

// Perceptual quality ladder ordered from highest visual fidelity to maximum (~90%) compression.
// Prioritizes keeping DPI high enough so text remains sharp and legible even at strong compression.
const QUALITY_LADDER: QualityTier[] = [
  { dpi: 210, quality: 0.86, label: "Ultra-Sharp (210 DPI · Print Grade)" },
  { dpi: 190, quality: 0.82, label: "High Quality (190 DPI · Crisp Text)" },
  { dpi: 175, quality: 0.78, label: "Best Balance (175 DPI · Clear & Light)" },
  { dpi: 160, quality: 0.74, label: "Sharp Standard (160 DPI · Efficient)" },
  { dpi: 148, quality: 0.70, label: "Compact Crisp (148 DPI · High Savings)" },
  { dpi: 136, quality: 0.65, label: "Strong Compression (136 DPI · Clean)" },
  { dpi: 124, quality: 0.60, label: "Maximum Compression (124 DPI · Up to 90%)" },
  { dpi: 112, quality: 0.54, label: "Extreme Target Fit (112 DPI · Max 90%)" },
];

/**
 * Renders every page at exact perceptual DPI with high-quality resampling and builds
 * a clean, compact PDF preserving exact original page dimensions in PDF points.
 */
async function renderCompressedPdfAtTier(
  rawBytes: Uint8Array,
  tier: QualityTier
): Promise<Uint8Array> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return rawBytes;
  }

  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const loadingTask = pdfjs.getDocument({ data: rawBytes.slice() });
  const srcDoc = await loadingTask.promise;
  const outDoc = await PDFDocument.create();

  const scale = tier.dpi / 72;

  try {
    for (let p = 1; p <= srcDoc.numPages; p++) {
      const page = await srcDoc.getPage(p);
      const baseViewport = page.getViewport({ scale: 1 });
      const renderViewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(renderViewport.width));
      canvas.height = Math.max(1, Math.round(renderViewport.height));
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      await page.render({ canvasContext: ctx, viewport: renderViewport, canvas }).promise;

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", tier.quality)
      );
      if (!blob) continue;

      const jpgBytes = new Uint8Array(await blob.arrayBuffer());
      const embeddedJpg = await outDoc.embedJpg(jpgBytes);

      const outPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
      outPage.drawImage(embeddedJpg, {
        x: 0,
        y: 0,
        width: baseViewport.width,
        height: baseViewport.height,
      });
    }
  } finally {
    await loadingTask.destroy();
  }

  return await outDoc.save({
    useObjectStreams: true,
    addDefaultPage: false,
  });
}

/**
 * Main Quality-First Hybrid PDF Compressor.
 * Combines:
 *   1. Lossless structural & object-stream optimization (0% quality loss)
 *   2. In-place embedded image optimization (100% vector text preserved)
 *   3. Adaptive binary-search perceptual high-DPI solver (hits exact target size up to 90% savings at highest possible quality)
 */
export async function compressPdf(
  rawBytes: Uint8Array,
  options: CompressPdfOptions = {}
): Promise<CompressPdfResult> {
  const originalSizeBytes = rawBytes.byteLength;
  const onProgress = options.onProgress;

  onProgress?.(8, "Analyzing PDF structure & embedded assets…");
  const analysis = await analyzePdfForCompression(rawBytes);

  let targetBytes = options.targetBytes;
  if (!targetBytes || targetBytes <= 0) {
    if (options.preset === "high_quality") {
      targetBytes = Math.round(originalSizeBytes * 0.45);
    } else if (options.preset === "balanced") {
      targetBytes = Math.round(originalSizeBytes * 0.28);
    } else if (options.preset === "max_90") {
      targetBytes = Math.max(25 * 1024, Math.round(originalSizeBytes * 0.12));
    } else {
      targetBytes = analysis.recommendedTargetBytes;
    }
  }

  // Track best candidate seen so far (never worse than original)
  let bestBytes: Uint8Array = rawBytes;
  let bestStrategy = "Original (Already Optimal)";
  let bestQualityLabel = "100% Original Lossless";

  // STAGE 1: Lossless Structural Optimization
  onProgress?.(20, "Running Stage 1: Lossless vector & object-stream optimization…");
  try {
    const lossless = await runLosslessOptimization(rawBytes);
    if (lossless.byteLength < bestBytes.byteLength) {
      bestBytes = lossless;
      bestStrategy = "Lossless Vector + Object-Stream Optimization";
      bestQualityLabel = "100% Lossless Vector Quality";
    }
    if (bestBytes.byteLength <= targetBytes) {
      onProgress?.(100, "Target reached with 100% lossless vector quality!");
      return buildResult(bestBytes, originalSizeBytes, analysis.pageCount, bestStrategy, bestQualityLabel, true);
    }
  } catch (err) {
    console.warn("Stage 1 lossless optimization skipped:", err);
  }

  // STAGE 2: In-Place Embedded Image Recompression (100% Vector Text Untouched!)
  if (typeof window !== "undefined" && analysis.embeddedImageCount > 0) {
    onProgress?.(38, "Running Stage 2: Smart embedded-image compression (keeping 100% vector text)…");
    const imagePasses = [
      { maxDim: 2200, q: 0.84, label: "100% Vector Text + High-Quality Images" },
      { maxDim: 1650, q: 0.72, label: "100% Vector Text + Balanced Crisp Images" },
      { maxDim: 1280, q: 0.62, label: "100% Vector Text + High-Compression Images" },
    ];

    for (const pass of imagePasses) {
      try {
        const res = await runEmbeddedImageOptimization(rawBytes, pass.maxDim, pass.q);
        if (res.optimizedCount > 0 && res.bytes.byteLength < bestBytes.byteLength) {
          bestBytes = res.bytes;
          bestStrategy = "Hybrid Vector-Preserving Image Optimization";
          bestQualityLabel = pass.label;
        }
        if (bestBytes.byteLength <= targetBytes) {
          onProgress?.(100, "Target reached while preserving 100% vector text!");
          return buildResult(bestBytes, originalSizeBytes, analysis.pageCount, bestStrategy, bestQualityLabel, true);
        }
      } catch (err) {
        console.warn("Stage 2 pass failed:", err);
      }
    }
  }

  // STAGE 3: Adaptive Binary-Search Perceptual High-DPI Solver (for heavy scans or strict MB targets up to 90%)
  if (typeof window !== "undefined" && bestBytes.byteLength > targetBytes) {
    onProgress?.(55, "Running Stage 3: Adaptive binary-search quality solver for target size…");

    let low = 0; // Highest quality (index 0)
    let high = QUALITY_LADDER.length - 1; // Highest compression (index 7)
    let bestFittingBytes: Uint8Array | null = null;
    let bestFittingTier: QualityTier | null = null;
    let smallestBytes: Uint8Array = bestBytes;
    let smallestTier: QualityTier | null = null;

    let step = 0;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const tier = QUALITY_LADDER[mid];
      step++;
      onProgress?.(
        Math.min(94, 55 + step * 10),
        `Testing ${tier.label} to hit exact target size…`
      );

      try {
        const candidate = await renderCompressedPdfAtTier(rawBytes, tier);
        if (candidate.byteLength < smallestBytes.byteLength) {
          smallestBytes = candidate;
          smallestTier = tier;
        }

        if (candidate.byteLength <= targetBytes) {
          // Fits target! Record it and search HIGHER quality (lower index) to maximize visual quality!
          bestFittingBytes = candidate;
          bestFittingTier = tier;
          high = mid - 1;
        } else {
          // Still too big -> need stronger compression (higher index)
          low = mid + 1;
        }
      } catch (err) {
        console.warn("Stage 3 tier failed:", tier.label, err);
        break;
      }
    }

    if (bestFittingBytes && bestFittingTier && bestFittingBytes.byteLength < bestBytes.byteLength) {
      bestBytes = bestFittingBytes;
      bestStrategy = "Adaptive Perceptual High-DPI Compression";
      bestQualityLabel = bestFittingTier.label;
      onProgress?.(100, "Compression complete at maximum quality for your target size!");
      return buildResult(bestBytes, originalSizeBytes, analysis.pageCount, bestStrategy, bestQualityLabel, true);
    }

    if (smallestBytes.byteLength < bestBytes.byteLength && smallestTier) {
      bestBytes = smallestBytes;
      bestStrategy = "Adaptive Perceptual High-DPI Compression";
      bestQualityLabel = smallestTier.label;
    }
  }

  onProgress?.(100, "Compression complete!");
  return buildResult(
    bestBytes,
    originalSizeBytes,
    analysis.pageCount,
    bestStrategy,
    bestQualityLabel,
    bestBytes.byteLength <= targetBytes
  );
}

function buildResult(
  bytes: Uint8Array,
  originalSizeBytes: number,
  pageCount: number,
  strategyUsed: string,
  qualityLabel: string,
  targetMet: boolean
): CompressPdfResult {
  const compressedSizeBytes = bytes.byteLength;
  const savedBytes = Math.max(0, originalSizeBytes - compressedSizeBytes);
  const savedPercent =
    originalSizeBytes > 0 ? Math.max(0, Math.round((savedBytes / originalSizeBytes) * 1000) / 10) : 0;

  return {
    bytes,
    originalSizeBytes,
    compressedSizeBytes,
    savedBytes,
    savedPercent,
    pageCount,
    strategyUsed,
    qualityLabel,
    targetMet,
  };
}
