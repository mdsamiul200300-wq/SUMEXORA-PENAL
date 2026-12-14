export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DISABLE_INPROCESS_WORKER !== "1" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { startWorker } = await import("./lib/worker");
    startWorker();
  }
}
