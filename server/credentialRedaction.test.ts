import assert from "node:assert/strict";
import test from "node:test";
import { redactCredentials, redactErrorBody } from "./credentialRedaction";

test("server errors and log messages redact nested credential values", () => {
  const synthetic = "closure-synthetic-credential";
  process.env.BUILDER_TEST_API_KEY = synthetic;
  try {
    assert.equal(redactCredentials(`Upstream rejected ${synthetic}`), "Upstream rejected [REDACTED]");
    assert.deepEqual(redactErrorBody({ detail: [{ message: synthetic, authorization: "short value" }] }),
      { detail: [{ message: "[REDACTED]", authorization: "[REDACTED]" }] });
  } finally {
    delete process.env.BUILDER_TEST_API_KEY;
  }
});
