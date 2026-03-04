export type WheelOutcome = {
  points: number;
  minigameKey?: string;
};

type ConfigCandidate = {
  outcomes?: Array<{ points?: number; weight?: number; minigameKey?: string }>;
};

export const pickWheelOutcome = (config: Record<string, unknown>): WheelOutcome => {
  const typed = config as ConfigCandidate;
  if (!Array.isArray(typed.outcomes) || typed.outcomes.length === 0) {
    return { points: 5 };
  }

  const normalized = typed.outcomes
    .map((entry) => ({
      points: Number(entry.points ?? 0),
      weight: Number(entry.weight ?? 0),
      minigameKey: typeof entry.minigameKey === "string" ? entry.minigameKey : undefined
    }))
    .filter((entry) => Number.isFinite(entry.points) && entry.points >= 0 && entry.weight > 0);

  if (normalized.length === 0) {
    return { points: 5 };
  }

  const totalWeight = normalized.reduce((sum, item) => sum + item.weight, 0);
  const random = Math.random() * totalWeight;
  let running = 0;
  for (const outcome of normalized) {
    running += outcome.weight;
    if (random <= running) {
      return {
        points: outcome.points,
        minigameKey: outcome.minigameKey
      };
    }
  }
  const fallback = normalized[normalized.length - 1];
  return {
    points: fallback.points,
    minigameKey: fallback.minigameKey
  };
};

