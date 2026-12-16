import { enquiryMessage, parseWhatsAppNumber, whatsAppLink, type Enquiry, type WhatsAppNumber } from "../shared/enquiry.ts";
import { PRESETS, type Palette } from "../shared/palette.ts";
import { el, mount } from "./dom.ts";
import { applyTheme, CUSTOM_START } from "./theme.ts";

type Room = { id: string; name: string; palette: Palette };
type Question = { key: keyof Enquiry; ask: string } & ({ choices: readonly string[] } | { placeholder: string });

const ROOMS: readonly Room[] = [...PRESETS, { id: "custom", name: "Your own two colours", palette: CUSTOM_START }];

const QUESTIONS: readonly Question[] = [
  { key: "runs", ask: "What do you run?", choices: ["ADHD coaching", "Writing group", "Co-working stream", "Something else"] },
  { key: "when", ask: "When would suit you?", choices: ["This week", "Next week", "Later on"] },
  { key: "handle", ask: "Where do your people follow you?", placeholder: "@handle or a link" },
];

const showPaints = (root: HTMLElement, name: HTMLElement, image: HTMLImageElement): void => {
  const buttons = ROOMS.map(({ id, name, palette: { bg, accent } }, i) => {
    const button = el("button", {
      type: "button",
      "aria-label": name,
      "aria-pressed": String(i === 0),
      "data-testid": `palette-${id}`,
    });
    button.style.background = `linear-gradient(135deg, ${bg} 50%, ${accent} 50%)`;
    return button;
  });
  buttons.forEach((button, i) =>
    button.addEventListener("click", () => {
      const room = ROOMS[i]!;
      for (const other of buttons) other.setAttribute("aria-pressed", String(other === button));
      applyTheme(room.palette);
      image.src = `/landing/room-${room.id}.webp`;
      name.textContent = `${room.name}. This is a real room in these colours.`;
    }),
  );
  mount(root, ...buttons);
};

const showEnquiry = (root: HTMLElement, number: WhatsAppNumber): void => {
  const answers: Enquiry = { runs: "", when: "", handle: "" };

  const show = (step: number, moveFocus = true): void => {
    const question = QUESTIONS[step];
    const heading = el("h3", { tabindex: "-1" }, question?.ask ?? "Ready to send");
    const back = el("button", { type: "button", class: "back" }, "Back");
    back.addEventListener("click", () => show(step - 1));
    mount(
      root,
      el("p", { class: "tag" }, question ? `Question ${step + 1} of ${QUESTIONS.length}` : "Last step"),
      heading,
      ...(question ? [answerTo(question, step)] : send()),
      ...(step > 0 ? [back] : []),
    );
    if (moveFocus) heading.focus({ preventScroll: true });
  };

  const answer = (question: Question, step: number, value: string): void => {
    answers[question.key] = value;
    show(step + 1);
  };

  const answerTo = (question: Question, step: number): HTMLElement => {
    if ("choices" in question) {
      const buttons = question.choices.map((choice) => {
        const button = el("button", { type: "button" }, choice);
        button.addEventListener("click", () => answer(question, step, choice));
        return button;
      });
      return el("div", { class: "choices", "data-question": question.key }, ...buttons);
    }
    const input = el("input", {
      "aria-label": question.ask,
      placeholder: question.placeholder,
      maxlength: "120",
      autocapitalize: "none",
      "data-testid": "enquiry-handle",
    });
    input.value = answers[question.key];
    const error = el("p", { class: "error", role: "alert", "data-testid": "enquiry-error" });
    const next = el("button", { class: "primary", "data-testid": "enquiry-next" }, "Next");
    const form = el("form", { "data-question": question.key }, input, error, next);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const value = input.value.trim();
      if (value) answer(question, step, value);
      else error.textContent = "Add a handle or a link so I can see what you do.";
    });
    return form;
  };

  const send = (): HTMLElement[] => [
    el("pre", {}, enquiryMessage(answers)),
    el(
      "a",
      { class: "button primary", href: whatsAppLink(number, answers), target: "_blank", rel: "noopener", "data-testid": "enquiry-send" },
      "Open in WhatsApp",
    ),
    el("p", { class: "note" }, "WhatsApp opens with this filled in. You press send. Cuppa doesn't save it."),
  ];

  show(0, false);
};

showPaints(
  document.getElementById("paints")!,
  document.getElementById("paint-name")!,
  document.querySelector<HTMLImageElement>("#room")!,
);
const offer = document.getElementById("free-session");
const number = parseWhatsAppNumber(offer?.dataset.offer);
if (number) showEnquiry(document.getElementById("enquiry")!, number);
