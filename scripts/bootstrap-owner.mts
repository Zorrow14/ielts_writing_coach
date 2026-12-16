/**
 * Creates the first account on an empty database. A fresh deploy has no admin,
 * so nobody can open /admin to make an invite. Two steps, run once each:
 *
 *   npm run bootstrap -- invite            # one single-use invite, valid 24 h
 *   (set SIGNUP_MODE=invite, sign up at /signup with the code, then:)
 *   npm run bootstrap -- promote --email you@example.com
 *   ... add --apply to either step: without it, nothing is written
 *
 * - `invite` refuses once any admin exists: after that, use /admin.
 * - `promote` refuses unless exactly one user has that email and no admin
 *   exists yet. Role is read from the database on every request, so the
 *   promotion takes effect without signing out.
 *
 * Output: the database ENDPOINT id (so you can see which database this is),
 * counts and ids. Never the connection string, never an email. The invite
 * code is printed once on --apply and stored only as its SHA-256.
 *
 * Self-contained on purpose (Node type stripping, no imports from lib/). The
 * code format must match lib/auth/invite-code.ts; tests/structure/bootstrap-owner
 * checks that the alphabet, length and hash are the same.
 */
import { parseArgs } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { neon } from "@neondatabase/serverless";

try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local; DATABASE_URL is expected in the environment.
}

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function newInviteCode(): { display: string; codeHash: string } {
  let canonical = "";
  for (const byte of randomBytes(16)) canonical += ALPHABET[byte & 31];
  return {
    display: canonical.match(/.{4}/g)!.join("-"),
    codeHash: createHash("sha256").update(canonical).digest("hex"),
  };
}

/**
 * Ends the run with an exit code. It throws instead of calling process.exit(),
 * which trips a libuv assertion on Windows once a connection exists; the
 * handler at the bottom sets process.exitCode.
 */
class Stop extends Error {
  code: number;
  constructor(code: number) {
    super("stop");
    this.code = code;
  }
}

function die(message: string, code: number): never {
  console.error(`bootstrap: ${message}`);
  throw new Stop(code);
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { email: { type: "string" }, apply: { type: "boolean", default: false } },
  });
  const step = positionals[0];
  if (step !== "invite" && step !== "promote") {
    die("usage: npm run bootstrap -- invite|promote [--email <address>] [--apply]", 2);
  }

  const url = process.env.DATABASE_URL;
  if (!url) die("DATABASE_URL is not set (put it in .env.local).", 2);
  let endpoint = "unknown";
  try {
    endpoint = new URL(url).hostname.split(".")[0].replace("-pooler", "");
  } catch {
    die("DATABASE_URL is not a URL.", 2);
  }
  console.log(`\n  target endpoint : ${endpoint}`);
  console.log(`  mode            : ${values.apply ? "APPLY" : "dry run"}`);

  const sql = neon(url);
  const [{ admins }] = (await sql`
    select count(*)::int as admins from users where role = 'admin'
  `) as { admins: number }[];
  console.log(`  admins now     : ${admins}`);
  if (admins > 0) die("an admin already exists: use /admin instead.", 1);

  if (step === "invite") {
    if (!values.apply) {
      console.log("  would create    : 1 invite, 1 use, expires in 24 hours\n");
      return;
    }
    const { display, codeHash } = newInviteCode();
    const [row] = (await sql`
      insert into invites (code_hash, label, max_uses, expires_at)
      values (${codeHash}, 'owner bootstrap', 1, now() + interval '24 hours')
      returning id
    `) as { id: string }[];
    console.log(`  invite id       : ${row.id}`);
    console.log(`  invite code     : ${display}   (shown once; not stored)\n`);
    return;
  }

  const email = values.email?.trim();
  if (!email) die("promote needs --email <address>.", 2);
  const matches = (await sql`
    select id from users where lower(email) = lower(${email})
  `) as { id: string }[];
  console.log(`  matching users  : ${matches.length}`);
  if (matches.length !== 1) die("expected exactly one user with that email.", 1);
  const id = matches[0].id;
  if (!values.apply) {
    console.log(`  would promote   : ${id} to admin\n`);
    return;
  }
  // The `not exists` repeats the check above inside the write, so two runs at
  // once cannot make two admins.
  const updated = (await sql`
    update users set role = 'admin'
    where id = ${id}
      and not exists (select 1 from users where role = 'admin')
    returning id
  `) as { id: string }[];
  if (updated.length !== 1) die("nothing changed: an admin appeared meanwhile.", 1);
  console.log(`  result          : ${id} is now admin\n`);
}

try {
  await main();
} catch (error) {
  if (!(error instanceof Stop)) throw error;
  process.exitCode = error.code;
}
