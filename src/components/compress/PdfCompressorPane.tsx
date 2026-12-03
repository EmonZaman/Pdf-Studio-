"use client";

import React, { useRef, useState } from "react";
import {
  analyzePdfForCompression,
  compressPdf,
  formatBytesToMb,
  PdfAnalysisResult,
  CompressPdfResult,
  CompressionPreset,
} from "@/lib/engine/pdf-compressor";
import { PdfCanvasStack } from "@/components/preview/PdfCanvasStack";
import {
  Upload,
  FileText,
  Sparkles,
  Download,
  RefreshCw,
  CheckCircle2,
  ShieldCheck,
  Gauge,
  Minimize2,
  AlertCircle,
  X,
} from "lucide-react";

interface PdfCompressorPaneProps {
  /** Optional helper to load the currently active Studio statement PDF directly */
  onLoadCurrentStatementPdf?: () => Promise<{ name: string; bytes: Uint8Array } | null>;
}

export const PdfCompressorPane: React.FC<PdfCompressorPaneProps> = ({
  onLoadCurrentStatementPdf,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState<string>("");
  const [originalBytes, setOriginalBytes] = useState<Uint8Array | null>(null);
  const [analysis, setAnalysis] = useState<PdfAnalysisResult | null>(null);

  const [preset, setPreset] = useState<CompressionPreset>("recommended");
  const [neededSizeMb, setNeededSizeMb] = useState<string>("");
  const [enhanceDocumentClarity, setEnhanceDocumentClarity] = useState<boolean>(true);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressStage, setProgressStage] = useState("");
  const [result, setResult] = useState<CompressPdfResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const loadPdfBytes = async (name: string, bytes: Uint8Array) => {
    setError(null);
    setResult(null);
    setIsAnalyzing(true);
    setFileName(name);
    setOriginalBytes(bytes);

    try {
      const info = await analyzePdfForCompression(bytes);
      setAnalysis(info);
      setPreset("recommended");
      setNeededSizeMb(info.recommendedTargetMb.toFixed(2));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not analyze this PDF file.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
      setError("Please upload a valid PDF (.pdf) file.");
      return;
    }
    const ab = await file.arrayBuffer();
    await loadPdfBytes(file.name, new Uint8Array(ab));
  };

  const handleLoadActiveStatement = async () => {
    if (!onLoadCurrentStatementPdf) return;
    setError(null);
    setIsAnalyzing(true);
    try {
      const active = await onLoadCurrentStatementPdf();
      if (active) {
        await loadPdfBytes(active.name, active.bytes);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load current statement PDF.");
      setIsAnalyzing(false);
    }
  };

  const handlePresetClick = (nextPreset: CompressionPreset) => {
    setPreset(nextPreset);
    if (!analysis) return;
    const origMb = analysis.originalSizeMb;
    if (nextPreset === "recommended") {
      setNeededSizeMb(analysis.recommendedTargetMb.toFixed(2));
    } else if (nextPreset === "high_quality") {
      setNeededSizeMb(Math.max(0.05, origMb * 0.45).toFixed(2));
    } else if (nextPreset === "balanced") {
      setNeededSizeMb(Math.max(0.05, origMb * 0.28).toFixed(2));
    } else if (nextPreset === "max_90") {
      setNeededSizeMb(Math.max(0.04, origMb * 0.12).toFixed(2));
    }
  };

  const handleCompress = async () => {
    if (!originalBytes || !analysis) return;
    setError(null);
    setIsCompressing(true);
    setProgressPct(5);
    setProgressStage("Initializing quality-preserving compression engine…");

    try {
      const parsedMb = parseFloat(neededSizeMb);
      const targetBytes =
        !isNaN(parsedMb) && parsedMb > 0
          ? Math.round(parsedMb * 1024 * 1024)
          : analysis.recommendedTargetBytes;

      const compressed = await compressPdf(originalBytes, {
        targetBytes,
        preset,
        enhanceDocumentClarity,
        onProgress: (pct, stage) => {
          setProgressPct(pct);
          setProgressStage(stage);
        },
      });

      setResult(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Compression failed.");
    } finally {
      setIsCompressing(false);
    }
  };

  const handleDownloadCompressed = () => {
    if (!result) return;
    const blob = new Blob([result.bytes as BlobPart], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const baseName = fileName.replace(/\.pdf$/i, "") || "document";
    a.download = `${baseName}-compressed.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleClear = () => {
    setFileName("");
    setOriginalBytes(null);
    setAnalysis(null);
    setResult(null);
    setError(null);
    setNeededSizeMb("");
    setProgressPct(0);
    setProgressStage("");
  };

  const previewBytes = result?.bytes || originalBytes;

  return (
    <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden bg-neutral-100">
      {/* Left Pane: Upload, Size Analysis, Needed Size & Compression Controls */}
      <div className="flex-1 lg:flex-none lg:w-[500px] xl:w-[540px] min-h-0 overflow-y-auto bg-white border-b lg:border-b-0 lg:border-r border-neutral-200 p-5 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3 border-b border-neutral-200 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shadow-xs shrink-0">
              <Minimize2 className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-neutral-900">
                Smart PDF Compressor (Up to 90%)
              </h2>
              <p className="text-[11px] text-neutral-500">
                Vector-preserving hybrid engine · Maximum size reduction without quality drop
              </p>
            </div>
          </div>
          {originalBytes && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear uploaded PDF"
              className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Upload Dropzone */}
        {!originalBytes ? (
          <div className="space-y-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFileChange(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-8 text-center transition-all cursor-pointer ${
                isDragging
                  ? "border-emerald-500 bg-emerald-50/70"
                  : "border-neutral-300 hover:border-emerald-400 hover:bg-neutral-50"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                onChange={(e) => {
                  handleFileChange(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center mx-auto mb-3">
                <Upload className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-neutral-900">
                Drop your PDF here or click to upload
              </p>
              <p className="text-xs text-neutral-500 mt-1">
                Shows exact size in MB, recommends best-quality target size, and compresses locally with zero quality drop
              </p>
            </div>

            {onLoadCurrentStatementPdf && (
              <button
                type="button"
                onClick={handleLoadActiveStatement}
                className="w-full py-2.5 px-4 rounded-xl border border-blue-200 bg-blue-50/70 hover:bg-blue-100/80 text-blue-700 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <FileText className="w-4 h-4" />
                <span>Or Load Active Studio Statement PDF</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Uploaded File Info & Original Size in MB */}
            <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-neutral-900 truncate">{fileName}</div>
                    <div className="text-[11px] text-neutral-500">
                      {analysis ? `${analysis.pageCount} ${analysis.pageCount === 1 ? "page" : "pages"} · ${analysis.embeddedImageCount} embedded image${analysis.embeddedImageCount === 1 ? "" : "s"}` : "Analyzing…"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 shrink-0 cursor-pointer"
                >
                  Change PDF
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="sr-only"
                  onChange={(e) => {
                    handleFileChange(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </div>

              {analysis && (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <div className="p-3 rounded-lg bg-white border border-neutral-200">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                      Original Size
                    </div>
                    <div className="text-base font-mono font-black text-neutral-900 mt-0.5">
                      {formatBytesToMb(analysis.originalSizeBytes)}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
                      <Sparkles className="w-3 h-3" />
                      <span>Recommended Best Quality</span>
                    </div>
                    <div className="text-base font-mono font-black text-emerald-800 mt-0.5">
                      {analysis.recommendedTargetMb.toFixed(2)} MB
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Smart Recommendation Banner */}
            {analysis && (
              <div className="p-3.5 rounded-xl bg-gradient-to-br from-emerald-50/80 via-white to-teal-50/60 border border-emerald-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <span>Best Quality Recommendation (~{analysis.recommendedSavingsPct}% smaller)</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handlePresetClick("recommended")}
                    className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold transition-colors cursor-pointer"
                  >
                    Use {analysis.recommendedTargetMb.toFixed(2)} MB
                  </button>
                </div>
                <p className="text-[11px] text-emerald-900/80 leading-relaxed">
                  {analysis.recommendationNote}
                </p>
              </div>
            )}

            {/* Needed Size (MB) Input + Quick Quality Presets */}
            {analysis && (
              <div className="p-4 rounded-xl bg-white border border-neutral-200 space-y-3.5 shadow-2xs">
                <div>
                  <label className="block text-xs font-bold text-neutral-800 mb-1 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <Gauge className="w-3.5 h-3.5 text-blue-600" />
                      <span>Needed / Target Size (MB)</span>
                    </span>
                    <span className="text-[10px] font-mono text-neutral-500">
                      Original: {analysis.originalSizeMb.toFixed(2)} MB
                    </span>
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      step="0.05"
                      min="0.02"
                      max={Math.max(1, Number(analysis.originalSizeMb.toFixed(2)))}
                      value={neededSizeMb}
                      onChange={(e) => {
                        setNeededSizeMb(e.target.value);
                        setPreset("custom");
                      }}
                      placeholder={analysis.recommendedTargetMb.toFixed(2)}
                      className="w-full pl-3.5 pr-12 py-2.5 border-2 border-blue-300 focus:border-blue-600 rounded-lg text-sm font-mono font-bold text-neutral-900 focus:ring-2 focus:ring-blue-500 outline-hidden"
                    />
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-neutral-400">
                      MB
                    </span>
                  </div>
                </div>

                {/* Preset Pills */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: "recommended", label: "Recommended", sub: "Best Quality" },
                      { id: "high_quality", label: "High Quality", sub: "~55% off" },
                      { id: "balanced", label: "Balanced", sub: "~72% off" },
                      { id: "max_90", label: "Max (90%)", sub: "Up to 90%" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handlePresetClick(item.id)}
                      className={`px-2 py-1.5 rounded-lg border text-center transition-all cursor-pointer ${
                        preset === item.id
                          ? "bg-blue-600 text-white border-blue-600 shadow-2xs"
                          : "bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-neutral-100"
                      }`}
                    >
                      <div className="text-[11px] font-bold leading-tight">{item.label}</div>
                      <div
                        className={`text-[9px] mt-0.5 ${
                          preset === item.id ? "text-blue-100" : "text-neutral-500"
                        }`}
                      >
                        {item.sub}
                      </div>
                    </button>
                  ))}
                </div>

                {/* Scanned Document Clarity Toggle */}
                <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 cursor-pointer hover:bg-neutral-100/80 transition-colors">
                  <input
                    type="checkbox"
                    checked={enhanceDocumentClarity}
                    onChange={(e) => setEnhanceDocumentClarity(e.target.checked)}
                    className="mt-0.5 rounded border-neutral-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-neutral-800 leading-tight">
                      MRC Laser Text-Mask &amp; Shadow Cleaning (Best Quality — Recommended)
                    </div>
                    <div className="text-[10px] text-neutral-500 leading-snug mt-0.5">
                      Separates crisp 160–175 DPI text &amp; tables from colored stamps/logos and strips scanner shadows — keeps tiny numbers razor-sharp strictly ≤ target MB.
                    </div>
                  </div>
                </label>

                {/* Compress Button */}
                <button
                  type="button"
                  disabled={isCompressing || isAnalyzing}
                  onClick={handleCompress}
                  className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 disabled:opacity-60 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
                >
                  {isCompressing ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Compressing… {progressPct}%</span>
                    </>
                  ) : (
                    <>
                      <Minimize2 className="w-4 h-4" />
                      <span>Compress PDF to {neededSizeMb || analysis.recommendedTargetMb.toFixed(2)} MB</span>
                    </>
                  )}
                </button>

                {/* Live Progress Bar */}
                {isCompressing && (
                  <div className="space-y-1.5 pt-1">
                    <div className="w-full h-2 bg-neutral-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-all duration-300"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-neutral-500">{progressStage}</p>
                  </div>
                )}
              </div>
            )}

            {/* Compression Result Card */}
            {result && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-300 space-y-3 shadow-xs animate-in fade-in duration-150">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-emerald-900 font-extrabold text-xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Compression Complete</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-mono text-[11px] font-bold">
                    -{result.savedPercent}% saved
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-lg bg-white border border-emerald-200">
                    <div className="text-[10px] text-neutral-500 font-semibold">Before</div>
                    <div className="text-xs font-mono font-bold text-neutral-700 line-through">
                      {formatBytesToMb(result.originalSizeBytes)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-emerald-300">
                    <div className="text-[10px] text-emerald-700 font-semibold">After</div>
                    <div className="text-sm font-mono font-black text-emerald-800">
                      {formatBytesToMb(result.compressedSizeBytes)}
                    </div>
                  </div>
                </div>

                <div className="text-[11px] text-emerald-900/90 space-y-0.5 bg-white/70 rounded-lg p-2.5 border border-emerald-200/70">
                  <div>
                    <span className="font-bold">Algorithm:</span> {result.strategyUsed}
                  </div>
                  <div>
                    <span className="font-bold">Quality Level:</span> {result.qualityLabel}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadCompressed}
                  className="w-full py-2.5 px-4 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Compressed PDF ({formatBytesToMb(result.compressedSizeBytes)})</span>
                </button>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Right Pane: Live Quality Verification Preview */}
      <div className="flex-1 min-h-[55vh] lg:min-h-0 flex flex-col bg-neutral-200/70">
        <div className="h-12 shrink-0 px-4 flex items-center justify-between bg-white border-b border-neutral-200">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span className="text-xs font-bold uppercase tracking-wider text-neutral-700">
              {result ? "Compressed PDF Quality Preview" : "Uploaded PDF Preview"}
            </span>
          </div>
          {result && (
            <span className="text-[11px] font-mono font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
              {formatBytesToMb(result.compressedSizeBytes)} · {result.qualityLabel}
            </span>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6">
          {previewBytes ? (
            <PdfCanvasStack bytes={previewBytes} />
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center text-neutral-400 gap-2 p-8">
              <FileText className="w-10 h-10 text-neutral-300" />
              <p className="text-sm font-semibold text-neutral-500">No PDF loaded yet</p>
              <p className="text-xs max-w-xs">
                Upload any PDF on the left to inspect its size in MB, see our best-quality recommendation, and preview the compressed quality live.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
