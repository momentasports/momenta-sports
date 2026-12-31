// Shared by the booking page and the order function.
globalThis.MomentaPricing = {
  quote({ sport, hours, racket = false, shuttle = false }, prices) {
    if (!hours.length) throw new Error("Select at least one hour.");
    const lines = [];
    const addLine = (label, quantity, rate) => {
      const existing = lines.find(l => l.label === label && l.rate === rate);
      if (existing) {
        existing.quantity += quantity;
        existing.amount += quantity * rate;
      } else lines.push({ label, quantity, rate, amount: quantity * rate });
    };
    const turf = sport === "Football" || sport === "Cricket";
    for (const hour of hours) {
      const time = String(hour).padStart(2, "0") + ":00:00";
      const row = prices.find(p => p.sport === sport &&
        p.shuttle_required === (turf ? null : false) &&
        p.start_time <= time && p.end_time > time);
      if (!row) throw new Error("A price is missing for the selected hour.");
      const rate = Number(turf && hours.length >= 2 ? row.multi_hour_rate : row.rate);
      if (!Number.isFinite(rate) || rate <= 0) throw new Error("Invalid booking rate.");
      addLine(turf ? "Turf court time" : "Badminton court time", 1, rate);
    }
    if (!turf && racket) addLine("Racket pair", hours.length, 100);
    if (!turf && shuttle) addLine("Shuttle", hours.length, 50);
    return { lines, total: lines.reduce((sum, line) => sum + line.amount, 0) };
  }
};
