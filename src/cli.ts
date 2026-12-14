#!/usr/bin/env node

import { main } from "./main.js";
import { CommandInterruptedError } from "./core/interruption.js";

process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") {
    throw error;
  }
  // Let the command settle and keep any more specific failure status.
  process.exitCode ||= 1;
});

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`agentrinse: ${message}\n`);
  process.exitCode = error instanceof CommandInterruptedError ? error.exitCode : 1;
});
