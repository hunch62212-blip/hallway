import { describe, expect, it } from "vitest";
import { scanWords } from "../src/lib/wordlist";
import { checkText } from "../src/lib/filter";

describe("word list", () => {
  it("catches blocked words in disguise", () => {
    for (const t of ["FUCK", "fuuuuck this", "f u c k", "fvck", "phuck off", "sh1t ok fuk", "ｆｕｃｋ", "send nudes pls", "pornhub", "l0li"])
      expect(scanWords(t), t).not.toBeNull();
  });
  it("leaves normal school chat alone", () => {
    for (const t of ["woops my bad", "whoops", "the raccoon ate my homework", "class assessment tomorrow", "scunthorpe united", "can you help with calculus", "lol", "lollipop", "cocktail recipe for science", "shitake mushrooms"])
      expect(scanWords(t), t).toBeNull();
  });
  it("puts minors above everything else", () => {
    expect(scanWords("fuck loli")?.cat).toBe("minors");
  });
  it("blocked words mean a timeout, risky phrases only get reported", () => {
    expect(checkText("fuck")).toMatchObject({ ok: false, timeout: true });
    expect(checkText("dont tell your parents")).toMatchObject({ ok: true, risk: "secrecy request" });
  });
});
