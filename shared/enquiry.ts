/** A WhatsApp number as wa.me takes it: country code first, digits only. */
export type WhatsAppNumber = string & { readonly __brand: "WhatsAppNumber" };

/** What a creator tells the founder before a first session. */
export type Enquiry = { runs: string; when: string; handle: string };

export const parseWhatsAppNumber = (value: unknown): WhatsAppNumber | null =>
  typeof value === "string" && /^[1-9]\d{7,14}$/.test(value) ? (value as WhatsAppNumber) : null;

export const enquiryMessage = ({ runs, when, handle }: Enquiry): string =>
  ["Hi! I'd like to run a free Cuppa session.", `What I run: ${runs}`, `When: ${when}`, `Find me at: ${handle}`].join("\n");

export const whatsAppLink = (number: WhatsAppNumber, enquiry: Enquiry): string =>
  `https://wa.me/${number}?text=${encodeURIComponent(enquiryMessage(enquiry))}`;
