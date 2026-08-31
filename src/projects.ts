import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { fixtureProject } from "./fixtures.js";

export const projectMappingSchema = z.object({
  id: z.string().trim().min(2).max(80).regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().trim().min(2).max(120),
  aliases: z.array(z.string().trim().min(1).max(120)).max(30),
  jiraProjects: z.array(z.string().trim().regex(/^[A-Z][A-Z0-9]+$/)).max(30),
  githubRepositories: z.array(z.string().trim().regex(/^[^/\s]+\/[^/\s]+$/)).max(50),
  branchAlias: z.string().trim().min(1).max(20).regex(/^[a-z0-9-]+$/),
});
export type ProjectMapping = z.infer<typeof projectMappingSchema>;

export class ProjectService {
  readonly filename: string;
  constructor(configDirectory: string) {
    this.filename = resolve(configDirectory, "projects.json");
    if (!this.read()) this.write([projectMappingSchema.parse(fixtureProject)]);
  }
  list(): ProjectMapping[] { return this.read() ?? []; }
  resolveJira(issueKey: string) { const key = issueKey.split("-")[0]?.toUpperCase(); return this.list().findLast((project) => project.jiraProjects.includes(key ?? "")); }
  resolveRepository(repository: string) { return this.list().findLast((project) => project.githubRepositories.some((candidate) => candidate.toLowerCase() === repository.toLowerCase())); }
  resolveReference(reference: string) { const normalized = reference.trim().toLowerCase(); return this.list().findLast((project) => project.id === normalized || project.name.toLowerCase() === normalized || project.aliases.some((alias) => alias.toLowerCase() === normalized)); }
  resolveText(text: string) {
    const normalized = text.toLowerCase();
    const candidates = this.list().flatMap((project) => [project.id, project.name, ...project.aliases].map((value) => ({ project, value: value.toLowerCase() }))).sort((left, right) => right.value.length - left.value.length);
    return candidates.find(({ value }) => new RegExp(`(^|[^a-z0-9])${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i").test(normalized))?.project;
  }
  get(id: string) { return this.list().find((project) => project.id === id); }
  save(input: unknown): ProjectMapping {
    const project = projectMappingSchema.parse(input);
    const projects = this.list(); const index = projects.findIndex(({ id }) => id === project.id);
    if (index >= 0) projects[index] = project; else projects.push(project);
    this.write(projects); return project;
  }
  private read(): ProjectMapping[] | undefined {
    try { return z.array(projectMappingSchema).parse(JSON.parse(readFileSync(this.filename, "utf8"))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  }
  private write(projects: ProjectMapping[]) { const temporary = `${this.filename}.tmp`; writeFileSync(temporary, `${JSON.stringify(projects, null, 2)}\n`, { mode: 0o600 }); renameSync(temporary, this.filename); }
}
