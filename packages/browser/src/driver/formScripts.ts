// SPDX-License-Identifier: AGPL-3.0-or-later
// Functions that run in an isolated world of a page's top frame, for saved
// addresses (decision 0144). The host sends each one's source, so none may use
// anything outside its own body: the fill and the watcher take the classifier,
// `addressPartOf`, as their first argument, composed by the sources below.
//
// As in `pageScripts.ts`, the page's own names are declared here for this module
// alone: a program that imports the driver, such as the server's, has no DOM
// library. What the page answers can be changed by its script; the host checks it.

/** The parts of a form's element these functions use. */
interface FormElement {
  readonly tagName: string;
  readonly isConnected: boolean;
  readonly shadowRoot: { readonly activeElement: FormElement | null } | null;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
  getRootNode(): unknown;
  closest(selectors: string): FormElement | null;
  dispatchEvent(event: FormEvent): boolean;
}

interface FormControl extends FormElement {
  readonly disabled: boolean;
  readonly form: FormOwner | null;
  readonly labels: ArrayLike<{ readonly innerText: string }> | null;
  readonly name: string;
  readonly id: string;
  value: string;
}

interface FormInput extends FormControl {
  readonly type: string;
  readonly readOnly: boolean;
  readonly placeholder: string;
}

interface FormTextArea extends FormControl {
  readonly rows: number;
  readonly readOnly: boolean;
  readonly placeholder: string;
}

interface FormOption {
  readonly value: string;
  readonly text: string;
  readonly defaultSelected: boolean;
}

interface FormSelect extends FormControl {
  readonly options: ArrayLike<FormOption>;
  readonly selectedIndex: number;
}

interface FormOwner {
  readonly elements: ArrayLike<unknown>;
}

interface FormRoot {
  querySelectorAll(selectors: string): ArrayLike<unknown>;
}

interface FormDocument extends FormRoot {
  readonly activeElement: FormElement | null;
  readonly readyState: string;
  readonly documentElement: { readonly lang: string };
}

/** An event a script makes, to tell the page a field changed. */
interface FormEvent {
  readonly type: string;
}

/** An event as a listener of the window hears it. */
interface FormDomEvent {
  readonly isTrusted: boolean;
  readonly target: unknown;
  readonly key?: unknown;
  composedPath(): ReadonlyArray<unknown>;
}

interface FormClass<T> {
  new (): T;
  readonly prototype: T;
}

declare const document: FormDocument;
declare const Document: FormClass<FormRoot>;
declare const ShadowRoot: FormClass<FormRoot>;
declare const HTMLFormElement: FormClass<FormOwner & FormElement>;
declare const HTMLInputElement: FormClass<FormInput>;
declare const HTMLTextAreaElement: FormClass<FormTextArea>;
declare const HTMLSelectElement: FormClass<FormSelect>;
declare const Element: FormClass<FormElement>;
declare const Event: new (type: string, init: { readonly bubbles: boolean }) => FormEvent;
declare const location: { readonly href: string; readonly origin: string };
declare const navigator: { readonly language: string };
declare const getComputedStyle: (element: FormElement) => { readonly visibility: string };
declare const setTimeout: (run: () => void, ms: number) => unknown;
declare const addEventListener: (
  type: string,
  listener: (event: FormDomEvent) => void,
  capture: boolean,
) => void;
declare const self: unknown;
declare const top: unknown;

/**
 * The part of an address a form's field takes. `street` is the whole street
 * address, or its first line where the form has a field for the second;
 * `countryCode` takes a two-letter code where `country` takes a name.
 */
export type AddressPart =
  | "name"
  | "given"
  | "additional"
  | "family"
  | "organization"
  | "street"
  | "line2"
  | "line3"
  | "neighborhood"
  | "city"
  | "region"
  | "postal"
  | "country"
  | "countryCode"
  | "phone"
  | "email";

/** An address as the fill takes it and the watcher reports it: `AddressFields` in the page. */
export interface PageAddress {
  readonly name: string;
  readonly organization: string;
  readonly streetAddress: string;
  readonly neighborhood: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
  /** An ISO 3166-1 alpha-2 code, or empty. */
  readonly country: string;
  readonly phone: string;
  readonly email: string;
}

/**
 * The part of an address `field` takes, or null for an element that takes
 * none. Its `autocomplete` attribute decides first, as in a browser's own
 * autofill: a token for an address part names it, one for anything else
 * (a card, a password, a one-time code) keeps the field out. A field with
 * none, or with one a browser does not know, is read by what names it: its
 * name, id, labels, placeholder and `aria-label`, in English, Portuguese and
 * Spanish. A field that asks for a card, a password, a document number or a
 * search is never an address's.
 */
export const addressPartOf = (field: unknown): AddressPart | null => {
  if (
    !(field instanceof HTMLInputElement) &&
    !(field instanceof HTMLTextAreaElement) &&
    !(field instanceof HTMLSelectElement)
  )
    return null;
  if (
    field instanceof HTMLInputElement &&
    !["text", "email", "tel", "search", "number"].includes(field.type)
  )
    return null;
  const tokens = (field.getAttribute("autocomplete") ?? "")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(
      (token) =>
        token !== "" &&
        !token.startsWith("section-") &&
        !["shipping", "billing", "home", "work", "mobile", "fax", "pager"].includes(token),
    );
  const token = tokens.at(-1);
  const byToken: Readonly<Record<string, AddressPart>> = {
    name: "name",
    "given-name": "given",
    "additional-name": "additional",
    "family-name": "family",
    organization: "organization",
    "street-address": "street",
    "address-line1": "street",
    "address-line2": "line2",
    "address-line3": "line3",
    "address-level3": "neighborhood",
    "address-level2": "city",
    "address-level1": "region",
    "postal-code": "postal",
    country: "countryCode",
    "country-name": "country",
    tel: "phone",
    "tel-national": "phone",
    email: "email",
  };
  if (token !== undefined) {
    const named = byToken[token];
    if (named !== undefined) return named;
    const other =
      /^(cc-|bday|transaction-|honorific-|tel-)/.test(token) ||
      [
        "username",
        "new-password",
        "current-password",
        "one-time-code",
        "organization-title",
        "nickname",
        "sex",
        "url",
        "photo",
        "impp",
        "language",
        "address-level4",
        "webauthn",
      ].includes(token);
    if (other) return null;
  }
  const said = [
    field.name,
    field.id,
    ...Array.from(field.labels ?? [], (label) => label.innerText),
    field instanceof HTMLSelectElement ? "" : field.placeholder,
    field.getAttribute("aria-label") ?? "",
  ].join(" ");
  const text = said
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");
  if (
    /\b(card|cc|cvv|cvc|csc|expir\w*|tarjeta|cartao|password|senha|contrasena|search|busca|buscar|coupon|cupom|cupon|promo\w*|captcha|user ?name|usuario|login|cpf|cnpj|rg|documento?|ssn|tax|vat|dni|birth\w*|nascimento)\b/.test(
      text,
    )
  )
    return null;
  if (field instanceof HTMLInputElement && field.type === "email") return "email";
  if (field instanceof HTMLInputElement && field.type === "tel") return "phone";
  const rules: ReadonlyArray<readonly [RegExp, AddressPart | null]> = [
    [/\b(e ?mail|correo)\b/, "email"],
    [/\b(phone|telephone|tel|telefone|telefono|celular|cel|mobile|whats ?app|fone)\b/, "phone"],
    [/\b(zip|zip ?code|postal|post ?code|postcode|cep|codigo postal|cod postal)\b/, "postal"],
    [/\b(country|pais)\b/, "country"],
    [/\b(state|province|region|estado|uf|provincia|county)\b/, "region"],
    [/\b(city|town|cidade|ciudad|municipio|localidade|localidad)\b/, "city"],
    [/\b(bairro|neighbou?rhood|district|barrio|colonia|suburb|distrito)\b/, "neighborhood"],
    [/\b(company|organi[sz]ation|business|empresa|organizacao|organizacion)\b/, "organization"],
    [/\b(address|addr|line|endereco|direccion)( ?line)? ?3\b/, "line3"],
    [
      /\b(address|addr|line|endereco|direccion)( ?line)? ?2\b|\b(complemento|complement|apartment|apt|suite|apto|apartamento|depto|andar|bloco)\b/,
      "line2",
    ],
    // A house number of its own is left for the person: a saved street keeps it in its line.
    [/\b(number|numero|num|nro)\b/, null],
    [
      /\b(address|addr|street|rua|logradouro|endereco|direccion|calle|avenida)\b|\bline ?1\b/,
      "street",
    ],
    [/\b(last ?name|family ?name|surname|lname|sobrenome|apellidos?)\b/, "family"],
    [/\b(middle ?name|nome do meio|segundo nombre)\b/, "additional"],
    [/\b(first ?name|given ?name|fname|primeiro nome|prenome)\b/, "given"],
    [/\b(name|nome|nombre|full ?name|recipient|destinatario)\b/, "name"],
  ];
  for (const [pattern, part] of rules) if (pattern.test(text)) return part;
  return null;
};

/**
 * Fills the form of the focused field with `address`, in one call with the
 * checks that it may: the page is at `url`, loaded, and its focus is on a
 * field (through open shadow roots) that takes part of an address. The
 * form is the focused field's, or the fields of its document outside any
 * form. Each field shown and enabled that is empty takes its part, the
 * focused one whatever it holds, and a list does at its first choice; the
 * page hears an input and a change, as from a browser's own autofill. A
 * name is split for given, middle and family name fields; a street's lines
 * for line fields; a country is chosen by code or by name in the page's
 * language. Nothing is sent. Answers how many fields took a value, or why
 * none did.
 */
const fillAddress = (
  partOf: (field: unknown) => AddressPart | null,
  url: string,
  address: PageAddress,
): number | "field" | "navigated" | "loading" => {
  if (location.href !== url) return "navigated";
  if (document.readyState !== "complete") return "loading";
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  if (
    !(focused instanceof HTMLInputElement) &&
    !(focused instanceof HTMLTextAreaElement) &&
    !(focused instanceof HTMLSelectElement)
  )
    return "field";
  if (partOf(focused) === null) return "field";
  const root = focused.getRootNode();
  const scope =
    focused.form !== null
      ? Array.from(focused.form.elements)
      : root instanceof Document || root instanceof ShadowRoot
        ? Array.from(root.querySelectorAll("input, select, textarea")).filter(
            (element) =>
              (element instanceof HTMLInputElement ||
                element instanceof HTMLTextAreaElement ||
                element instanceof HTMLSelectElement) &&
              element.form === null,
          )
        : [focused];
  const shown = (field: FormInput | FormTextArea | FormSelect) => {
    if (field.disabled) return false;
    if (!(field instanceof HTMLSelectElement) && field.readOnly) return false;
    const box = field.getBoundingClientRect();
    return box.width >= 1 && box.height >= 1 && getComputedStyle(field).visibility === "visible";
  };
  const fields = scope.flatMap((element) => {
    if (
      !(element instanceof HTMLInputElement) &&
      !(element instanceof HTMLTextAreaElement) &&
      !(element instanceof HTMLSelectElement)
    )
      return [];
    const part = partOf(element);
    return part === null || !shown(element) ? [] : [{ field: element, part }];
  });
  const has = (part: AddressPart) => fields.some((each) => each.part === part);
  const words = address.name
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  const lines = address.streetAddress
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const lang = document.documentElement.lang;
  const countryName = (locale: string) => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" }).of(address.country) ?? "";
    } catch {
      return "";
    }
  };
  const pageCountry = address.country === "" ? "" : countryName(lang || navigator.language);
  const valueOf = (part: AddressPart, multiline: boolean): string => {
    switch (part) {
      case "name":
        return words.join(" ");
      case "given":
        return words[0] ?? "";
      case "additional":
        return words.slice(1, -1).join(" ");
      case "family":
        return has("additional")
          ? words.length > 1
            ? (words.at(-1) ?? "")
            : ""
          : words.slice(1).join(" ");
      case "organization":
        return address.organization;
      case "street":
        if (multiline) return lines.join("\n");
        return has("line2") ? (lines[0] ?? "") : lines.join(", ");
      case "line2":
        return has("line3") ? (lines[1] ?? "") : lines.slice(1).join(", ");
      case "line3":
        return lines.slice(2).join(", ");
      case "neighborhood":
        return address.neighborhood;
      case "city":
        return address.city;
      case "region":
        return address.region;
      case "postal":
        return address.postalCode;
      case "country":
        return pageCountry;
      case "countryCode":
        return address.country;
      case "phone":
        return address.phone;
      case "email":
        return address.email;
    }
  };
  const plain = (text: string) =>
    text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .trim()
      .toLowerCase();
  const told = (field: FormElement) => {
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  };
  let filled = 0;
  for (const { field, part } of fields) {
    if (field instanceof HTMLSelectElement) {
      const chosen = field.options[field.selectedIndex];
      if (field !== focused && field.selectedIndex > 0 && chosen?.defaultSelected !== true)
        continue;
      const wanted =
        part === "country" || part === "countryCode"
          ? [address.country, pageCountry, countryName("en"), countryName(navigator.language)]
          : [valueOf(part, false)];
      const names = wanted.map(plain).filter((name) => name !== "");
      if (names.length === 0) continue;
      const option = Array.from(field.options).find(
        (each) => names.includes(plain(each.value)) || names.includes(plain(each.text)),
      );
      if (option === undefined) continue;
      field.value = option.value;
      told(field);
      filled += 1;
      continue;
    }
    if (field !== focused && field.value !== "") continue;
    const value = valueOf(part, field instanceof HTMLTextAreaElement);
    if (value === "") continue;
    field.value = value;
    told(field);
    if (field.value !== "") filled += 1;
  }
  return filled === 0 ? "field" : filled;
};

/**
 * Watches the top frame's document for the person's address fields, for as
 * long as it lives, and hands `binding` (a function the host put in this
 * world) what it sees, as JSON:
 *
 * - `{ type: "focus", rect }` when the person clicks a field that takes part
 *   of an address, or presses the down arrow in one, as a browser's own list
 *   opens: the field's box in the viewport, where the host lists the saved
 *   addresses. No value of the page goes with it.
 * - `{ type: "blur" }` when the focus leaves that field, or the page scrolls.
 * - `{ type: "sent", origin, address }` when a form is sent (a submit, Enter
 *   in a field, a click on a button) holding a street and a city or postal
 *   code: the address it holds, from its fields shown, for the host to offer
 *   to save. The host decides whether the person sent it.
 */
const watchAddresses = (partOf: (field: unknown) => AddressPart | null, binding: string): void => {
  if (self !== top) return;
  const send = (message: unknown) => {
    const to: unknown = Reflect.get(globalThis, binding);
    if (typeof to === "function") Reflect.apply(to, undefined, [JSON.stringify(message)]);
  };
  const fieldOf = (event: FormDomEvent) => {
    const target = event.composedPath()[0] ?? event.target;
    return (target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement) &&
      partOf(target) !== null
      ? target
      : null;
  };
  let focused: FormElement | null = null;
  const deepActive = () => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  };
  const show = (field: FormInput | FormTextArea | FormSelect) => {
    if (field instanceof HTMLSelectElement || field.disabled || field.readOnly) return;
    const box = field.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return;
    focused = field;
    send({
      type: "focus",
      rect: { x: box.left, y: box.top, width: box.width, height: box.height },
    });
  };
  const hide = () => {
    if (focused === null) return;
    focused = null;
    send({ type: "blur" });
  };
  const plain = (text: string) =>
    text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .trim()
      .toLowerCase();
  const codeOf = (said: string): string => {
    const text = plain(said);
    if (/^[a-z]{2}$/.test(text)) return text.toUpperCase();
    if (text === "") return "";
    const locales = [document.documentElement.lang, navigator.language, "en"].filter(
      (locale) => locale !== "",
    );
    for (const locale of locales) {
      let names: Intl.DisplayNames;
      try {
        names = new Intl.DisplayNames([locale], { type: "region", fallback: "none" });
      } catch {
        continue;
      }
      for (let first = 65; first <= 90; first += 1)
        for (let second = 65; second <= 90; second += 1) {
          const code = String.fromCharCode(first, second);
          const name = names.of(code);
          if (name !== undefined && plain(name) === text) return code;
        }
    }
    return "";
  };
  const report = (from: unknown) => {
    const element = from instanceof Element ? from : null;
    const form = element?.closest("form") ?? null;
    const scope = Array.from(
      form instanceof HTMLFormElement
        ? form.elements
        : document.querySelectorAll("input, select, textarea"),
    );
    const parts = new Map<AddressPart, string>();
    for (const each of scope) {
      if (
        !(each instanceof HTMLInputElement) &&
        !(each instanceof HTMLTextAreaElement) &&
        !(each instanceof HTMLSelectElement)
      )
        continue;
      if (form === null && each.form !== null) continue;
      const part = partOf(each);
      const box = each.getBoundingClientRect();
      if (part === null || each.disabled || box.width < 1 || box.height < 1) continue;
      const value =
        each instanceof HTMLSelectElement
          ? each.selectedIndex < 0
            ? ""
            : part === "country" || part === "countryCode"
              ? (each.options[each.selectedIndex]?.value ?? "")
              : (each.options[each.selectedIndex]?.text ?? "")
          : each.value;
      const said = value.trim();
      if (said !== "" && !parts.has(part)) parts.set(part, said);
    }
    const part = (name: AddressPart) => parts.get(name) ?? "";
    const street = [part("street"), part("line2"), part("line3")]
      .filter((line) => line !== "")
      .join("\n");
    if (street === "" || (part("city") === "" && part("postal") === "")) return;
    const name =
      part("name") ||
      [part("given"), part("additional"), part("family")].filter((each) => each !== "").join(" ");
    const country = codeOf(part("countryCode") || part("country"));
    send({
      type: "sent",
      // The document's origin, read in this world, where the page cannot change what it reads.
      origin: location.origin,
      address: {
        name,
        organization: part("organization"),
        streetAddress: street,
        neighborhood: part("neighborhood"),
        city: part("city"),
        region: part("region"),
        postalCode: part("postal"),
        country,
        phone: part("phone"),
        email: part("email"),
      },
    });
  };
  // Once the focus has moved: a click on the next field asked for it already.
  addEventListener(
    "focusout",
    (event) => {
      if (event.isTrusted)
        setTimeout(() => {
          if (focused !== null && deepActive() !== focused) hide();
        }, 0);
    },
    true,
  );
  addEventListener(
    "mousedown",
    (event) => {
      if (!event.isTrusted) return;
      const field = fieldOf(event);
      if (field === null) hide();
      else show(field);
    },
    true,
  );
  addEventListener("scroll", hide, true);
  addEventListener(
    "submit",
    (event) => {
      if (event.isTrusted) report(event.target);
    },
    true,
  );
  addEventListener(
    "keydown",
    (event) => {
      if (!event.isTrusted) return;
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) report(event.target);
      if (event.key === "ArrowDown") {
        const field = fieldOf(event);
        if (field !== null) show(field);
      }
    },
    true,
  );
  addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const pressed = event.target.closest(
        'button, input[type="submit"], input[type="image"], [role="button"]',
      );
      if (pressed !== null) report(pressed);
    },
    true,
  );
};

/** `fillAddress` with its classifier, as a declaration `Runtime.callFunctionOn` calls with `(url, address)`. */
export const fillAddressDeclaration = `function (url, address) { return (${fillAddress.toString()})(${addressPartOf.toString()}, url, address); }`;

/** `watchAddresses` with its classifier, as a script for a world that holds `binding`. */
export const watchAddressesSource = (binding: string): string =>
  `(${watchAddresses.toString()})(${addressPartOf.toString()}, ${JSON.stringify(binding)})`;
