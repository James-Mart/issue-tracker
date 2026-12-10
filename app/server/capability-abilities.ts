export const ABILITIES = [
  "editFiles",
  "runCommands",
  "delegate",
  "verificationStack",
  "driveBrowser",
  "searchWeb",
] as const;

export type Ability = (typeof ABILITIES)[number];
