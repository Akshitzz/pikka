import { expect, test } from "bun:test";
import sample from "../../../protocol/status.json";
import { statusSchema } from "./index";

test("reads the daemon status and rejects unknown versions", () => {
  expect(sample).toEqual(statusSchema.parse(sample));
  expect(statusSchema.safeParse({ ...sample, version: 2 }).success).toBe(false);
});
