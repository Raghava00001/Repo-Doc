import { Writable } from "node:stream";
import pino from "pino";
import { describe, expect, it } from "vitest";
import { REDACT_PATHS } from "./logger.js";

describe("logger redaction", () => {
  it("never writes session cookies, bearer tokens or GitHub tokens", () => {
    let output = "";
    const sink = new Writable({
      write(chunk, _encoding, done) {
        output += chunk.toString();
        done();
      }
    });
    const log = pino({ redact: REDACT_PATHS }, sink);

    log.info(
      {
        req: { headers: { cookie: "rd_session=eyJsecret", authorization: "Bearer eyJsecret2" } },
        res: { headers: { "set-cookie": "rd_session=eyJsecret3; HttpOnly" } },
        token: "ghp_secret4"
      },
      "request"
    );

    expect(output).not.toMatch(/eyJsecret|ghp_secret/);
    expect(output).toContain("[Redacted]");
  });
});
