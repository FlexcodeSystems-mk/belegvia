// Euro reference rates of the European Central Bank. One euro costs this many units of the other currency.
// The rate is a help for the reports. The user can always type another rate.
const cache = new Map<string, { rate: number; date: string; fetchedAt: number }>();

export async function ecbRate(currency: string, date: string): Promise<{ currency: string; rate: number; date: string; source: string }> {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("The currency must be a three-letter code.");
  if (currency === "EUR") return { currency, rate: 1, date, source: "fixed" };
  const key = `${currency}|${date}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.fetchedAt < 6 * 3600_000) return { currency, rate: hit.rate, date: hit.date, source: "ECB" };
  // Rates exist for working days only: ask for the ten days up to the date and take the last one.
  const start = new Date(new Date(`${date}T00:00:00Z`).getTime() - 10 * 86400000).toISOString().slice(0, 10);
  const base = process.env.ECB_RATES_URL ?? "https://data-api.ecb.europa.eu/service/data/EXR";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let text: string;
  try {
    const response = await fetch(`${base}/D.${currency}.EUR.SP00.A?startPeriod=${start}&endPeriod=${date}&format=csvdata`, { signal: controller.signal, headers: { accept: "text/csv" } });
    if (!response.ok) throw new Error(String(response.status));
    text = await response.text();
  } catch {
    throw new Error("The exchange rate could not be fetched. Please enter it by hand.");
  } finally {
    clearTimeout(timer);
  }
  const rows = text.trim().split(/\r?\n/);
  const header = (rows.shift() ?? "").split(",");
  const dateColumn = header.indexOf("TIME_PERIOD");
  const valueColumn = header.indexOf("OBS_VALUE");
  const last = rows.map((row) => row.split(",")).filter((cells) => Number(cells[valueColumn]) > 0).pop();
  if (dateColumn < 0 || valueColumn < 0 || !last) throw new Error("There is no exchange rate for this currency and day. Please enter it by hand.");
  const result = { rate: Number(last[valueColumn]), date: String(last[dateColumn]) };
  cache.set(key, { ...result, fetchedAt: Date.now() });
  return { currency, ...result, source: "ECB" };
}
