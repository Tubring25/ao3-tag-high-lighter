import { ruleMutationHandlers } from "../storage/ruleStorage";
import { settingsMutationHandlers } from "../storage/settingsStorage";
import type { StorageMutation, StorageMutationResponse } from "../storage/mutationClient";

export function isStorageMutation(message: unknown): message is StorageMutation {
  if (typeof message !== "object" || message === null) return false;
  const candidate = message as Partial<StorageMutation>;
  return candidate.type === "STORAGE_MUTATION" &&
    typeof candidate.operation === "string" &&
    Object.hasOwn(handlers, candidate.operation) && Array.isArray(candidate.args);
}

const handlers = { ...ruleMutationHandlers, ...settingsMutationHandlers };

/** A message from another context, or a background-only task such as the post-update migration. */
type StorageMutationJob = StorageMutation | (() => Promise<void>);

export function createStorageMutationQueue(): (job: StorageMutationJob) => Promise<StorageMutationResponse> {
  let tail: Promise<unknown> = Promise.resolve();
  return (job) => {
    const result = tail.then(async (): Promise<StorageMutationResponse> => {
      try {
        if (typeof job === "function") {
          await job();
          return { ok: true };
        }
        if (job.operation === "appendPattern") {
          const { rule, changed } = await handlers.appendPattern(...job.args);
          return changed ? { ok: true, value: rule } : { ok: true, value: rule, unchanged: true };
        }
        return { ok: true, value: await executeMutation(job) };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    });
    tail = result;
    return result;
  };
}

function executeMutation(message: Exclude<StorageMutation, { operation: "appendPattern" }>) {
  switch (message.operation) {
    case "addRule": return handlers.addRule(...message.args);
    case "updateRule": return handlers.updateRule(...message.args);
    case "saveRuleEdit": return handlers.saveRuleEdit(...message.args);
    case "deleteRule": return handlers.deleteRule(...message.args);
    case "deleteRules": return handlers.deleteRules(...message.args);
    case "toggleRule": return handlers.toggleRule(...message.args);
    case "saveSettings": return handlers.saveSettings(...message.args);
    case "resetSettings": return handlers.resetSettings(...message.args);
  }
}
