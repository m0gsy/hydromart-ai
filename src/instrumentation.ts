/**
 * Next runs this once when a server process starts, and compiles it for the edge runtime as
 * well. AI-5: the AI web's sweeps (src/lib/sweeps.ts) run in the Node.js server only. The import
 * sits inside the runtime check, the shape Next documents, so the edge bundle never pulls in the
 * database driver.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./instrumentation-node');
  }
}
