/* SB3 Text Converter — background worker.
 * Loads JSZip, the sb-edit (Leopard) bundle, and the shared converter,
 * then converts projects off the main thread.
 */
"use strict";

importScripts("jszip.min.js", "vendor/sb-edit.js", "converter.js");

self.onmessage = async (event) => {
  const data = event.data || {};
  if (data.type !== "convert") return;
  const report = (phase) => {
    self.postMessage({ type: "progress", runId: data.runId, phase });
  };
  try {
    const result = await SB3TEXT.convert(data.payload, report);
    self.postMessage({
      type: "done",
      runId: data.runId,
      markdown: result.markdown,
      stats: result.stats,
    });
  } catch (error) {
    self.postMessage({
      type: "error",
      runId: data.runId,
      code: error && error.code ? error.code : "",
      message: error && error.message ? error.message : String(error),
    });
  }
};
