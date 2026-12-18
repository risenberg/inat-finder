export function dateDaysAgo(days, now = new Date()) {
  const date = new Date(now);
  date.setDate(date.getDate() - Number(days));
  return date.toISOString().slice(0, 10);
}

export function missingSpecies(nearby, observed) {
  const observedIds = new Set(observed.map(({ taxon }) => taxon.id));
  return nearby.filter(({ taxon }) => !observedIds.has(taxon.id));
}
