import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

export const scoutSettingsSchema = z.object({
  resultDensity: z.enum(["comfortable", "compact"]).default("comfortable"),
  jiraFreshnessMinutes: z.number().int().min(0).max(10_080).default(15),
  githubFreshnessMinutes: z.number().int().min(0).max(10_080).default(10),
  contextSummaryCharacterLimit: z.number().int().min(8_000).max(200_000).default(40_000),
  showDevelopmentDiagnostics: z.boolean().default(false),
});

export type ScoutSettings = z.infer<typeof scoutSettingsSchema>;
export const defaultScoutSettings: ScoutSettings = scoutSettingsSchema.parse({});

export class SettingsService {
  readonly filename: string;

  constructor(configDirectory: string) {
    this.filename = resolve(configDirectory, "content.json");
    if (!this.read()) this.write(defaultScoutSettings);
  }

  get(): ScoutSettings {
    return this.read() ?? defaultScoutSettings;
  }

  save(input: unknown): ScoutSettings {
    const settings = scoutSettingsSchema.parse(input);
    this.write(settings);
    return settings;
  }

  private read(): ScoutSettings | undefined {
    try {
      return scoutSettingsSchema.parse(JSON.parse(readFileSync(this.filename, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  private write(settings: ScoutSettings): void {
    const temporary = `${this.filename}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, this.filename);
  }
}
