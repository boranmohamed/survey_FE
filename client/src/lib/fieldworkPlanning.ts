import { fieldworkLevels, type FieldworkTiming } from "@shared/routes";

type Profile = FieldworkTiming["profiles"][number];

export function fieldworkEffort(profile: Profile, interviews: number, householdSize: number, dwellingsPerBuilding: number, householdsPerDwelling: number) {
  const isDwelling = profile.unit === "dwelling";
  const dwellingCount = Math.ceil(interviews / (isDwelling ? 1 : householdsPerDwelling));
  const counts = {
    interview: interviews,
    building: Math.ceil(dwellingCount / dwellingsPerBuilding),
    dwelling: dwellingCount,
    household: isDwelling ? 0 : interviews,
    person: isDwelling ? 0 : interviews * householdSize,
  };
  return fieldworkLevels.reduce((total, level) => {
    const effort = profile.seconds[level];
    return {
      low: total.low + counts[level] * (effort?.low ?? 0),
      high: total.high + counts[level] * (effort?.high ?? 0),
    };
  }, { low: 0, high: 0 });
}

export function requiredFieldworkTeam(hours: number, dailyHours: number, deadline: number) {
  if (!Number.isFinite(hours) || hours < 0 || !Number.isFinite(dailyHours) ||
      dailyHours <= 0 || dailyHours > 24 || !Number.isSafeInteger(deadline) || deadline < 1) return undefined;
  return Math.ceil(hours / (dailyHours * deadline));
}
