import { t } from "../../shared/i18n";

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

export function button(text: string, onClick: () => void, className = "mobile-button"): HTMLButtonElement {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

export function actionBar(...actions: HTMLButtonElement[]): HTMLElement {
  const footer = element("footer", "mobile-actions");
  footer.append(...actions);
  return footer;
}

export function formActions(form: HTMLFormElement, label: string, cancel: () => void): HTMLElement {
  const submit = element("button", "mobile-button mobile-primary", label);
  submit.type = "submit";
  submit.setAttribute("form", form.id);
  return actionBar(button(t("optionsCancel"), cancel), submit);
}

export function segments<T extends string>(
  name: string, label: string, choices: readonly T[], current: T, format: (value: T) => string,
  onChange?: (value: T) => void,
): HTMLFieldSetElement {
  const group = element("fieldset", "mobile-segments");
  group.append(element("legend", "", label));
  const row = element("div", "mobile-segment-row");
  for (const value of choices) {
    const option = element("label", "mobile-segment");
    const input = element("input");
    input.type = "radio";
    input.name = name;
    input.value = value;
    input.checked = value === current;
    if (onChange) input.addEventListener("change", () => onChange(value));
    option.append(input, element("span", "", format(value)));
    row.append(option);
  }
  group.append(row);
  return group;
}

export function switchInput(label: string, checked: boolean): HTMLInputElement {
  const input = element("input", "mobile-switch");
  input.type = "checkbox";
  input.setAttribute("role", "switch");
  input.setAttribute("aria-label", label);
  input.checked = checked;
  return input;
}

export function setNotice(notice: HTMLElement, text: string, tone: "success" | "error" = "error"): void {
  notice.textContent = text;
  notice.dataset.tone = tone;
  notice.hidden = !text;
}
