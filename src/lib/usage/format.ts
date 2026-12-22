const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export const formatTokens = (n: number) => compact.format(n);

export const formatUsd = (n: number) =>
  n > 0 && n < 0.01 ? "<$0.01"
    : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const formatExact = (n: number) => n.toLocaleString("en-US");
