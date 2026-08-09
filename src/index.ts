import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { closeDb, getDb } from "./db/connection.js";
import { migrate } from "./db/schema.js";
import { logger } from "./lib/logger.js";
import { schedulerService } from "./modules/scheduler/scheduler.service.js";

function main(): void {
  const db = getDb();
  migrate(db);

  const app = createApp();
  const host = "0.0.0.0";
  const port = process.env.PORT ? Number(process.env.PORT) : env.PORT;
  const server = app.listen(port, host, () => {
    logger.info("Autonomous AI Creator API listening", {
      url: `http://${host}:${port}`,
      port,
      env: env.NODE_ENV,
    });
  });

  // Autonomous loop: agents created via /init are picked up by the persistent
  // scheduler and start working without any further request.
  schedulerService.start();

  const shutdown = (signal: string): void => {
    logger.info(`Received ${signal}, shutting down`);
    schedulerService.stop();
    server.close(() => {
      closeDb();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main();
