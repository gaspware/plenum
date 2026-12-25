import { getDb } from "@/db";
import { missingSignInConfig } from "@/lib/config";

import { findOwner } from "./access";
import { setupCode } from "./accounts";

export async function logSetupCode() {
  if (missingSignInConfig().length > 0 || (await findOwner(getDb()))) return;
  console.log(`Plenum has no owner yet. Open ${process.env.APP_URL}/setup. Setup code: ${setupCode()}`);
}
