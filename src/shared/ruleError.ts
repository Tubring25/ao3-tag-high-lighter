import { t } from "./i18n";

export function formatRuleSaveError(error: unknown): string {
  if (error instanceof Error && error.message.startsWith("Duplicate rule:")) {
    return t("ruleDuplicate");
  }
  if (error instanceof Error && /^(Rule changed:|Rule not found:)/.test(error.message)) {
    return t("ruleChanged");
  }
  if (error instanceof Error && error.message.startsWith("Source rule changed:")) {
    return t("ruleMoveChanged");
  }
  return t("ruleSaveFailed");
}
