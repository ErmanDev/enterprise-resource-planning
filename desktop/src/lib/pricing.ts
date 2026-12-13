// The pricing estimate, kept free of React and Supabase so it can be tested
// (tests/pricing.test.ts). Suggestions only: no selling price is changed here.

export interface Assumptions {
  /** What a fresh egg costs to buy. */
  eggCost: number;
  rawAddition: number;
  cookedAddition: number;
  /** Eggs loaded for each good piece (balut or penoy): 1.25 = 80% recovery. */
  eggsPerGood: number;
  /** Raw balut used for each cooked one. */
  rawPerCooked: number;
  /** Operating and production expenses of the month, and the good pieces they are shared over. */
  expenses: number;
  produced: number;
}

export interface Estimate {
  addition: number;
  /** Egg cost + addition. The addition is not profit: losses and expenses come off it. */
  suggested: number;
  /** Eggs and balut lost on the way to one good piece, at egg cost. */
  losses: number;
  /** Egg cost + losses. */
  goodsCost: number;
  /** Null when nothing was produced to share the expenses over. */
  expenseShare: number | null;
  /** The price at which a piece earns nothing. */
  breakEven: number | null;
  grossMargin: number;
  profitPerPiece: number | null;
  totalProfit: number | null;
}

export function estimate(kind: "raw" | "cooked", a: Assumptions, price: number, pieces: number): Estimate {
  const addition = kind === "raw" ? a.rawAddition : a.cookedAddition;
  const goodsCost = a.eggCost * a.eggsPerGood * (kind === "cooked" ? a.rawPerCooked : 1);
  const expenseShare = a.produced > 0 ? a.expenses / a.produced : null;
  const breakEven = expenseShare === null ? null : goodsCost + expenseShare;
  const profitPerPiece = breakEven === null ? null : price - breakEven;
  return {
    addition,
    suggested: a.eggCost + addition,
    losses: goodsCost - a.eggCost,
    goodsCost,
    expenseShare,
    breakEven,
    grossMargin: price - goodsCost,
    profitPerPiece,
    totalProfit: profitPerPiece === null ? null : profitPerPiece * pieces,
  };
}
