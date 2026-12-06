/** Owner accounts, by auth user id (never by username: anyone could sign up with a name).
 *  Owners can grant or remove admin and can't be acted on by other admins.
 *  Admin itself is never given at sign-up; an owner grants it in Admin → Users. */
export const OWNER_IDS = [
  "4770a1c3-92ab-44bd-88d9-f15835170541", // harshannh62212 (site owner)
];
export const isOwner = (id: string | null | undefined) => !!id && OWNER_IDS.includes(id);
