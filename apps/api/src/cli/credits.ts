/**
 * Admin tool for AI credits, run on the server that holds the database:
 *
 *   npm --prefix apps/api run credits -- show <email>
 *   npm --prefix apps/api run credits -- grant <email> <credits>
 *   npm --prefix apps/api run credits -- allowance <email> <credits|default>
 *
 * "grant" adds credits for the current period only. "allowance" changes what the
 * user gets every period, starting now. For an account that should never be
 * charged, add its email to UNLIMITED_CREDIT_EMAILS instead.
 * The hosted demo keeps its database in Blob storage, so this tool is for local
 * and single-server installs.
 */
import { z } from "zod";
import { loadConfig } from "../config.js";
import { openDb } from "../db.js";
import { creditStatus, grantCredits, setAllowance } from "../lib/credits.js";
import { queryOne } from "../lib/sql.js";

const [command, email, value] = process.argv.slice(2);
const usage = "Usage: credits show <email> | grant <email> <credits> | allowance <email> <credits|default>";

function main(): number {
  if (!command || !email) {
    console.error(usage);
    return 1;
  }
  const config = loadConfig();
  const db = openDb(config.dataDir);
  try {
    let status;
    if (command === "show") {
      const user = queryOne(db, z.object({ id: z.string(), email: z.string() }), "SELECT id, email FROM users WHERE email = ?", email.trim().toLowerCase());
      if (!user) throw new Error(`No account with the email ${email}.`);
      status = creditStatus(db, user, config.credits);
    } else if (command === "grant") {
      status = grantCredits(db, email, Number(value), config.credits);
    } else if (command === "allowance") {
      status = setAllowance(db, email, value === "default" ? null : Number(value), config.credits);
    } else {
      console.error(usage);
      return 1;
    }
    console.log(JSON.stringify(status, null, 2));
    return 0;
  } catch (err) {
    console.error((err as Error).message);
    return 1;
  } finally {
    db.close();
  }
}

process.exitCode = main();
