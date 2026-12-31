import { cp, mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();
const output = resolve(root, "dist");
const publicFiles = [
  "index.html",
  "styles.css",
  "app.js",
  "booking-checkout.js",
  "booking-ui.js",
  "public-config.js",
  "momenta-logo.png",
  "momenta-logo-cropped.png",
  "admin",
  "images",
];

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const item of publicFiles) {
  await cp(resolve(root, item), resolve(output, item), { recursive: true });
}
await mkdir(resolve(output, "supabase/functions/_shared"), { recursive: true });
await cp(resolve(root, "supabase/functions/_shared/booking-pricing.js"),
  resolve(output, "supabase/functions/_shared/booking-pricing.js"));
