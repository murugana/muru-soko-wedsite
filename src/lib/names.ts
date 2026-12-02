/**
 * The name to greet a guest by: the first word of their first name. Guest records sometimes hold a middle name or
 * initial in `firstName` ("Aparna J", "Vaisagh Viswanathan"); the greeting uses only "Aparna" / "Vaisagh".
 */
export function greetingName(firstName: string): string {
  return firstName.trim().split(/\s+/)[0] ?? "";
}
