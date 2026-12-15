// Removes .testbuild/ before each test compile. The speaking app once counted a
// stale compiled test (a deleted .ts whose .js lingered), which inflated its
// test totals; starting from an empty folder makes that impossible.
import { rmSync } from "node:fs";
rmSync(".testbuild", { recursive: true, force: true });
