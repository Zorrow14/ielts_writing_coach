/**
 * scripts/bootstrap-owner.mts cannot import lib/ (Node type stripping), so it
 * repeats the invite-code format. A drift would make its code fail /signup.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("bootstrap-owner matches lib/auth/invite-code.ts", () => {
  const script = read("scripts/bootstrap-owner.mts");
  const lib = read("lib/auth/invite-code.ts");
  const alphabet = (code: string) => /const ALPHABET = "([^"]+)"/.exec(code)?.[1];

  it("same alphabet", () => {
    assert.ok(alphabet(lib), "alphabet not found in lib");
    assert.equal(alphabet(script), alphabet(lib));
  });

  it("16 characters, low 5 bits of each byte, shown in groups of 4", () => {
    assert.match(lib, /const CODE_LENGTH = 16;/);
    assert.match(script, /randomBytes\(16\)/);
    assert.match(script, /ALPHABET\[byte & 31\]/);
    assert.match(script, /\.match\(\/\.\{4\}\/g\)!\.join\("-"\)/);
  });

  it("stores the SHA-256 hex of the canonical code, never the code", () => {
    assert.match(lib, /createHash\("sha256"\)\.update\(canonical\)\.digest\("hex"\)/);
    assert.match(script, /createHash\("sha256"\)\.update\(canonical\)\.digest\("hex"\)/);
    assert.match(script, /values \(\$\{codeHash\},/);
    assert.doesNotMatch(script, /values \(\$\{display\}/);
  });

  it("refuses once an admin exists, and the promotion re-checks inside the write", () => {
    assert.match(script, /if \(admins > 0\) die\(/);
    assert.match(script, /and not exists \(select 1 from users where role = 'admin'\)/);
  });

  it("never prints the connection string or an email", () => {
    assert.doesNotMatch(script, /console\.log\([^)]*\b(url|email)\b/);
  });
});
