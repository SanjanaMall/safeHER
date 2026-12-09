import { describe, it, expect } from "vitest";
import { encode, decode, sign, verify, currentMinute, MAX_SMS_LENGTH } from "./index";

const SECRET = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const OTHER_SECRET = "ff02030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f00";

const P1 = { shortId: "k7x2m9", lat: 23.2599, lng: 77.4126, minute: 29916000, counter: 3 };
const P2 = { shortId: "ab12cd", lat: -33.8688, lng: 151.2093, minute: 29916001, counter: 10 };

describe("sms-protocol", () => {
  it("matches the fixed test vectors", () => {
    expect(sign("SH1|k7x2m9|23.25990,77.41260|29916000|3", SECRET)).toBe("94523277");
    expect(encode(P1, SECRET)).toBe("SH1|k7x2m9|23.25990,77.41260|29916000|3|94523277");
    expect(encode(P2, SECRET)).toBe("SH1|ab12cd|-33.86880,151.20930|29916001|10|33ee8f14");
  });

  it("round-trips encode and decode", () => {
    const d = decode(encode(P1, SECRET));
    expect(d).not.toBeNull();
    expect(d!.shortId).toBe("k7x2m9");
    expect(d!.lat).toBeCloseTo(23.2599, 5);
    expect(d!.lng).toBeCloseTo(77.4126, 5);
    expect(d!.minute).toBe(29916000);
    expect(d!.counter).toBe(3);
    expect(verify(d!.signedPart, d!.mac, SECRET)).toBe(true);
  });

  it("rejects a wrong secret", () => {
    const d = decode(encode(P1, SECRET))!;
    expect(verify(d.signedPart, d.mac, OTHER_SECRET)).toBe(false);
  });

  it("detects tampered coordinates", () => {
    const tampered = encode(P1, SECRET).replace("23.25990", "23.26990");
    const d = decode(tampered)!;
    expect(verify(d.signedPart, d.mac, SECRET)).toBe(false);
  });

  it("detects a tampered counter", () => {
    const tampered = encode(P1, SECRET).replace("|3|", "|4|");
    const d = decode(tampered)!;
    expect(verify(d.signedPart, d.mac, SECRET)).toBe(false);
  });

  it("rejects malformed messages", () => {
    expect(decode("")).toBeNull();
    expect(decode("hello")).toBeNull();
    expect(decode("SH2|k7x2m9|23.25990,77.41260|29916000|3|94523277")).toBeNull();
    expect(decode("SH1|k7x2m9|23.25990,77.41260|29916000|94523277")).toBeNull();
    expect(decode("SH1|k7x2m9|200.00000,77.41260|29916000|3|94523277")).toBeNull();
    expect(decode("SH1|k7x2m9|23.25990,77.41260|29916000|3|zzzzzzzz")).toBeNull();
    expect(decode("SH1|k7x2m9|,|29916000|3|94523277")).toBeNull();
  });

  it("keeps messages inside one 160-character SMS", () => {
    expect(encode(P2, SECRET).length).toBeLessThanOrEqual(MAX_SMS_LENGTH);
  });

  it("computes the current minute", () => {
    expect(currentMinute(5 * 60000 + 123)).toBe(5);
  });
});
