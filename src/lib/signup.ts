import { checkName } from "./filter";

export const MIN_AGE = 13;
export function ageFrom(birthdate: string, today = new Date()) {
  const b = new Date(birthdate + "T00:00:00");
  let age = today.getFullYear() - b.getFullYear();
  const m = today.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < b.getDate())) age--;
  return age;
}
export function validateSignup(s: { username: string; display_name: string; birthdate: string }): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.birthdate)) return "Enter your birthday.";
  const birth = new Date(s.birthdate + "T00:00:00Z");
  if (!Number.isFinite(birth.getTime()) || birth.toISOString().slice(0, 10) !== s.birthdate) return "Enter a real birthday.";
  const age = ageFrom(s.birthdate);
  if (Number.isNaN(age) || age > 100) return "Enter a real birthday.";
  if (age < MIN_AGE) return "UNDER_13";
  if (!/^[a-z0-9_.]{3,20}$/.test(s.username)) return "Usernames are 3–20 characters: lowercase letters, numbers, _ and .";
  return checkName(s.username) ?? checkName(s.display_name);
}
// COPPA-style neutral age screen: once someone enters an under-13 birthday we don't let them retry right away.
export const AGE_LOCK_KEY = "hallway:agelock";
