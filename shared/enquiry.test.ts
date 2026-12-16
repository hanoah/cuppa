import { describe, expect, it } from "vitest";
import { parseWhatsAppNumber, whatsAppLink } from "./enquiry.ts";

describe("enquiry", () => {
  it("opens a WhatsApp chat with every answer intact", () => {
    const enquiry = { runs: "Writing group", when: "Next week", handle: "@focus & friends #1" };
    const link = new URL(whatsAppLink(parseWhatsAppNumber("15555550100")!, enquiry));
    expect(link.origin + link.pathname).toBe("https://wa.me/15555550100");
    expect([...link.searchParams.keys()]).toEqual(["text"]);
    for (const answer of Object.values(enquiry)) expect(link.searchParams.get("text")).toContain(answer);
  });

  it.each([undefined, "", "+1 555 555 0100", "0555550100", "123", "15555550100/evil"])("refuses %s as a number", (value) => {
    expect(parseWhatsAppNumber(value)).toBeNull();
  });
});
