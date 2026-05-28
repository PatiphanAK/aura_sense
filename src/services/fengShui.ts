// Self-contained Ba Zhai (Eight Mansions / 八宅) feng shui calculator.
// Determines a person's Kua number from birth year + gender, then maps every
// compass direction to one of 8 qualities (4 auspicious, 4 inauspicious) used
// for bed-direction guidance. No external API.

export type Direction = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

export const DIRECTIONS: Direction[] = [
  "N", "NE", "E", "SE", "S", "SW", "W", "NW",
];

export const DIRECTION_DEGREES: Record<Direction, number> = {
  N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315,
};

export const DIRECTION_LABEL_TH: Record<Direction, string> = {
  N: "เหนือ",
  NE: "ตะวันออกเฉียงเหนือ",
  E: "ตะวันออก",
  SE: "ตะวันออกเฉียงใต้",
  S: "ใต้",
  SW: "ตะวันตกเฉียงใต้",
  W: "ตะวันตก",
  NW: "ตะวันตกเฉียงเหนือ",
};

export type Gender = "male" | "female";

export type QualityKey =
  | "sheng_chi"   // 生氣 — wealth & success (best)
  | "tian_yi"     // 天醫 — heavenly doctor / health (ideal for bed-head)
  | "nien_yen"    // 年延 — love & longevity
  | "fu_wei"      // 伏位 — stability & calm
  | "ho_hai"      // 禍害 — minor misfortune
  | "wu_kwei"     // 五鬼 — five ghosts / conflict
  | "liu_sha"     // 六煞 — six killings / stress
  | "chueh_ming"; // 絕命 — total loss (worst)

export interface Quality {
  key: QualityKey;
  th: string;
  chinese: string;
  hint: string;
  /** 1 = best, 8 = worst. */
  rank: number;
  good: boolean;
  color: string;
}

export const QUALITY: Record<QualityKey, Quality> = {
  sheng_chi: {
    key: "sheng_chi", chinese: "生氣", th: "เซิงชี่ – ความสำเร็จ",
    hint: "พลังบวกที่สุด เสริมการงานและทรัพย์",
    rank: 1, good: true, color: "#10b981",
  },
  tian_yi: {
    key: "tian_yi", chinese: "天醫", th: "เทียนอี – สุขภาพ",
    hint: "เหมาะหันหัวเตียง พักผ่อนลึก ฟื้นฟูสุขภาพ",
    rank: 2, good: true, color: "#22c55e",
  },
  nien_yen: {
    key: "nien_yen", chinese: "年延", th: "เหนียนเอี้ยน – ความรัก",
    hint: "เสริมความสัมพันธ์และอายุยืน",
    rank: 3, good: true, color: "#3b82f6",
  },
  fu_wei: {
    key: "fu_wei", chinese: "伏位", th: "ฝูเว่ย – ความสงบ",
    hint: "พลังนิ่ง สมาธิดี เหมาะกับการพักผ่อนเบา",
    rank: 4, good: true, color: "#0ea5e9",
  },
  ho_hai: {
    key: "ho_hai", chinese: "禍害", th: "ฮั่วไห่ – อุปสรรค",
    hint: "ไม่ราบรื่นเล็กน้อย หลีกเลี่ยงได้ดีกว่า",
    rank: 5, good: false, color: "#f59e0b",
  },
  wu_kwei: {
    key: "wu_kwei", chinese: "五鬼", th: "อู่กุ่ย – ผีห้าตน",
    hint: "ขัดแย้ง เสียทรัพย์ นินทา",
    rank: 6, good: false, color: "#f97316",
  },
  liu_sha: {
    key: "liu_sha", chinese: "六煞", th: "ลิ่วซา – ความเครียด",
    hint: "นอนไม่หลับ ตึงเครียด ไม่ควรหันหัวเตียง",
    rank: 7, good: false, color: "#ef4444",
  },
  chueh_ming: {
    key: "chueh_ming", chinese: "絕命", th: "เจี๋ยมิ่ง – พลังตกต่ำ",
    hint: "แย่ที่สุด ห้ามหันหัวเตียงไปทางนี้",
    rank: 8, good: false, color: "#b91c1c",
  },
};

/** Eight Mansions table: per Kua, every direction maps to one of 8 qualities. */
const KUA_TABLE: Record<number, Record<Direction, QualityKey>> = {
  1: { SE: "sheng_chi", E:  "tian_yi", S:  "nien_yen", N:  "fu_wei",
       W:  "ho_hai",    NE: "wu_kwei", NW: "liu_sha",  SW: "chueh_ming" },
  2: { NE: "sheng_chi", W:  "tian_yi", NW: "nien_yen", SW: "fu_wei",
       E:  "ho_hai",    SE: "wu_kwei", S:  "liu_sha",  N:  "chueh_ming" },
  3: { S:  "sheng_chi", N:  "tian_yi", SE: "nien_yen", E:  "fu_wei",
       SW: "ho_hai",    NW: "wu_kwei", NE: "liu_sha",  W:  "chueh_ming" },
  4: { N:  "sheng_chi", S:  "tian_yi", E:  "nien_yen", SE: "fu_wei",
       NW: "ho_hai",    SW: "wu_kwei", W:  "liu_sha",  NE: "chueh_ming" },
  6: { W:  "sheng_chi", NE: "tian_yi", SW: "nien_yen", NW: "fu_wei",
       SE: "ho_hai",    E:  "wu_kwei", N:  "liu_sha",  S:  "chueh_ming" },
  7: { NW: "sheng_chi", SW: "tian_yi", NE: "nien_yen", W:  "fu_wei",
       N:  "ho_hai",    S:  "wu_kwei", SE: "liu_sha",  E:  "chueh_ming" },
  8: { SW: "sheng_chi", NW: "tian_yi", W:  "nien_yen", NE: "fu_wei",
       S:  "ho_hai",    N:  "wu_kwei", E:  "liu_sha",  SE: "chueh_ming" },
  9: { E:  "sheng_chi", SE: "tian_yi", N:  "nien_yen", S:  "fu_wei",
       NE: "ho_hai",    W:  "wu_kwei", SW: "liu_sha",  NW: "chueh_ming" },
};

const KUA_INFO: Record<number, { trigram: string; element: string }> = {
  1: { trigram: "Kan ☵",  element: "น้ำ" },
  2: { trigram: "Kun ☷",  element: "ดินใหญ่" },
  3: { trigram: "Zhen ☳", element: "ไม้ใหญ่" },
  4: { trigram: "Xun ☴",  element: "ไม้เล็ก" },
  6: { trigram: "Qian ☰", element: "ทองใหญ่" },
  7: { trigram: "Dui ☱",  element: "ทองเล็ก" },
  8: { trigram: "Gen ☶",  element: "ดินเล็ก" },
  9: { trigram: "Li ☲",   element: "ไฟ" },
};

export interface KuaResult {
  number: number;
  group: "east" | "west";
  groupTh: string;
  trigram: string;
  element: string;
}

function reduceToDigit(n: number): number {
  let v = Math.abs(n);
  while (v >= 10) v = Math.floor(v / 10) + (v % 10);
  return v;
}

/**
 * Modern Kua formula. Lunar New Year is approximated to Feb 4 (Lichun): birthdays
 * before that fall under the previous lunar year. Kua 5 maps to 2 for males and
 * 8 for females (the classical substitution rule).
 */
export function computeKua(
  birthYear: number,
  gender: Gender,
  birthMonth = 6,
  birthDay = 15,
): KuaResult {
  let year = birthYear;
  if (birthMonth === 1 || (birthMonth === 2 && birthDay < 4)) year -= 1;

  const last2 = year % 100;
  const digitSum = reduceToDigit(last2);

  let kua: number;
  if (year < 2000) {
    kua = gender === "male" ? reduceToDigit(10 - digitSum) : reduceToDigit(5 + digitSum);
  } else {
    kua = gender === "male" ? reduceToDigit(9 - digitSum) : reduceToDigit(6 + digitSum);
  }

  if (kua === 0) kua = 9;
  if (kua === 5) kua = gender === "male" ? 2 : 8;

  const group: "east" | "west" =
    [1, 3, 4, 9].includes(kua) ? "east" : "west";

  const info = KUA_INFO[kua]!;
  return {
    number: kua,
    group,
    groupTh: group === "east" ? "ตะวันออก" : "ตะวันตก",
    trigram: info.trigram,
    element: info.element,
  };
}

export function qualityForDirection(kua: number, dir: Direction): Quality {
  return QUALITY[KUA_TABLE[kua]![dir]];
}

export interface DirectionQuality {
  dir: Direction;
  quality: Quality;
}

/** Returns all 8 directions ranked from best (Sheng Chi) to worst (Chueh Ming). */
export function rankedDirections(kua: number): DirectionQuality[] {
  const table = KUA_TABLE[kua]!;
  return DIRECTIONS.map((dir) => ({ dir, quality: QUALITY[table[dir]] })).sort(
    (a, b) => a.quality.rank - b.quality.rank,
  );
}

export function nearestDirection(degrees: number): Direction {
  const d = ((degrees % 360) + 360) % 360;
  return DIRECTIONS[Math.round(d / 45) % 8]!;
}
