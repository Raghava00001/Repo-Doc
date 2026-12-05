import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcEnv = path.join(rootDir, ".env.example");
// The API loads .env from its own folder (apps/api), as the README says.
const destEnv = path.join(rootDir, "apps", "api", ".env");

if (!fs.existsSync(destEnv)) {
  if (fs.existsSync(srcEnv)) {
    fs.copyFileSync(srcEnv, destEnv);
    console.log("Created apps/api/.env from .env.example");
  } else {
    console.warn("Warning: .env.example not found. Cannot create .env");
  }
} else {
  console.log("apps/api/.env already exists. Skipping copy.");
}
