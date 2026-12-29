// Versioned, allowlisted configuration; no user-supplied SVG, HTML or URLs.
export const personaOptions = {
  face: ["oval", "round", "square"],
  skin: ["#F8D7BA", "#EDB88D", "#C98A58", "#A96B46", "#794A35", "#503125"],
  hair: ["crop", "sweep", "curls", "bob", "long", "bun", "bald"],
  hairColor: ["#261C20", "#59392C", "#A45F36", "#D6AE62", "#82828B", "#7B4268"],
  eyes: ["round", "almond", "smile"],
  eyeColor: ["#49342A", "#446D8C", "#638066", "#26252D"],
  brows: ["soft", "straight", "bold"],
  beard: ["none", "stubble", "mustache", "full"],
  glasses: ["none", "round", "square"],
  earrings: ["none", "studs", "hoops"],
  hat: ["none", "beanie", "cap"],
  shirt: ["tee", "collar", "hoodie"],
  shirtColor: ["#2F6478", "#426649", "#B45349", "#D4A657", "#4B465E", "#EFE8DC"],
  background: ["#DDEAE8", "#E4DBF4", "#F9E4D2", "#D6E4F5", "#F6D7E3", "#E8EBCB"],
} as const;

export type Persona = { version: 1 } & { [K in keyof typeof personaOptions]: (typeof personaOptions)[K][number] };
export const defaultPersona: Persona = {
  version: 1, face: "oval", skin: "#EDB88D", hair: "sweep", hairColor: "#59392C",
  eyes: "almond", eyeColor: "#49342A", brows: "soft", beard: "none",
  glasses: "none", earrings: "none", hat: "none", shirt: "tee",
  shirtColor: "#2F6478", background: "#DDEAE8",
};
export function parsePersona(value: unknown): Persona | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || Object.keys(record).length !== Object.keys(personaOptions).length + 1) return null;
  for (const key of Object.keys(personaOptions) as (keyof typeof personaOptions)[]) {
    if (!(personaOptions[key] as readonly unknown[]).includes(record[key])) return null;
  }
  return Object.fromEntries([["version",1], ...Object.keys(personaOptions).map(key => [key, record[key]])]) as Persona;
}
export function randomPersona(): Persona {
  return {version:1,...Object.fromEntries(Object.entries(personaOptions).map(([key,values])=>[key,values[Math.floor(Math.random()*values.length)]]))} as Persona;
}
