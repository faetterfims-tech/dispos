/**
 * Værktøjerne i dispos. Et nyt værktøj = en mappe under /app + en linje her.
 */
export interface Tool {
  href: string;
  name: string;
  description: string;
  icon: string;
}

export const tools: Tool[] = [
  {
    href: "/strom",
    name: "Strøm",
    description: "Dagens og morgendagens elpriser og jeres forbrug fra Eloverblik.",
    icon: "⚡",
  },
  {
    href: "/solceller",
    name: "Solceller",
    description: "Hvad anlægget og batterierne faktisk sparer, time for time.",
    icon: "☀️",
  },
  {
    href: "/traening",
    name: "Træning",
    description: "Log pas, vægte og gentagelser, og se fremgangen.",
    icon: "💪",
  },
  {
    href: "/massage",
    name: "Massage",
    description: "Tirsdag og torsdag: timer, ønsker og hvem der skylder minutter.",
    icon: "💆",
  },
];
