// Track overlapping file selections until their reads settle. Replacing the
// draft clears the tickets so a late result cannot add files to its successor.
export interface SourceChecks {
  pendingSourceChecks: symbol[];
  withSourceCheck: (read: (current: () => boolean) => Promise<void>) => Promise<void>;
}

export function sourceChecks(
  set: (patch: Pick<SourceChecks, "pendingSourceChecks">) => void,
  get: () => SourceChecks,
): SourceChecks {
  return {
    pendingSourceChecks: [],
    withSourceCheck: async (read) => {
      const ticket = Symbol();
      set({ pendingSourceChecks: [...get().pendingSourceChecks, ticket] });
      const current = () => get().pendingSourceChecks.includes(ticket);
      try {
        await read(current);
      } finally {
        if (current()) set({ pendingSourceChecks: get().pendingSourceChecks.filter((item) => item !== ticket) });
      }
    },
  };
}

export const PENDING_SOURCE_MESSAGE = "Wait for the selected files to finish loading.";
