/**
 * pdf.js ships no types for its worker module. It is imported only to be
 * handed to pdf.js as `globalThis.pdfjsWorker` (lib/modules/wire-sheets/pdf.ts).
 */
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
