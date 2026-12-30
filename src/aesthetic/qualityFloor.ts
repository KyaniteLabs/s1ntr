export const JUDGE_PASSING_THRESHOLD = 0.6;
export const ADMISSION_BROKEN_FLOOR = 0.4;
export function meetsQualityFloor(score: number, floor = ADMISSION_BROKEN_FLOOR): boolean { return Number.isFinite(score) && score >= floor && score <= 1; }
