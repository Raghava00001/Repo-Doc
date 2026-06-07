import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcEnv = path.join(rootDir, ".env.example");
const destEnv = path.join(rootDir, ".env");

if (!fs.existsSync(destEnv)) {
  if (fs.existsSync(srcEnv)) {
    fs.copyFileSync(srcEnv, destEnv);
    console.log("Successfully created .env file by copying .env.example");
  } else {
    console.warn("Warning: .env.example not found. Cannot create .env");
  }
} else {
  console.log(".env file already exists. Skipping copy.");
}
