// The unauthenticated file adapter is only enabled on loopback during development.
process.env.HEARTH_LOCAL = "1";
process.argv.splice(2, 0, "dev", "--hostname", "127.0.0.1");
import("next/dist/bin/next");
