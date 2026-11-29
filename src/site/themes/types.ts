// A direction of the public site: colour tokens the one stylesheet is built from, plus the rules only that direction has.
export type Theme = {
  /** Page background. */ ground: string;
  /** Cards, fields, the skip link. */ surface: string;
  ink: string;
  /** Secondary text and field borders. */ muted: string;
  /** Hairlines. */ rule: string;
  /** Header and footer background. */ paper: string;
  link: string;
  hover: string;
  /** Primary button, and its hover. */ btn: string; btnHover: string; onBtn: string;
  /** Highlighted figure, secondary button hover. */ info: string;
  warn: string; warnBg: string;
  /** CSS appended after the shared rules. */ extra: string;
};
