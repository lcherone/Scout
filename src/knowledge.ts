import { z } from "zod";
import type { MemoryEntity, MemoryStore, KnowledgeProposal } from "./memory.js";
import type { ProjectService } from "./projects.js";
import { knowledgeTriageProposalSchema, type KnowledgeTriageProposal } from "./assistant.js";

export const knowledgeKinds = ["project", "jira_ticket", "person", "github_repository", "github_pull_request", "site", "tool"] as const;

export const entityInputSchema = z.object({
  kind: z.enum(knowledgeKinds),
  canonicalKey: z.string().trim().min(2).max(240).regex(/^[a-z0-9][a-z0-9:_./#-]*$/i, "Use letters, numbers, :, _, ., /, # or -."),
  name: z.string().trim().min(1).max(240),
  title: z.string().trim().max(500).optional(),
  data: z.record(z.string(), z.unknown()),
  mcpExposed: z.boolean().default(false),
});

export const aliasInputSchema = z.object({ alias: z.string().trim().min(1).max(240), mcpExposed: z.boolean().default(false) });
export const factInputSchema = z.object({
  category: z.string().trim().min(1).max(100).transform((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")),
  text: z.string().trim().min(1).max(5_000),
  mcpExposed: z.boolean().default(false),
});
export const relationshipInputSchema = z.object({
  relation: z.string().trim().min(1).max(100).transform((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")),
  toEntityId: z.string().uuid(),
  mcpExposed: z.boolean().default(false),
});

export const personIdentityInputSchema = z.object({
  toEntityId: z.string().uuid(),
  mcpExposed: z.boolean().default(false),
});

export const SAME_PERSON_RELATION = "same_person_as";

type RepositoryProposalPayload = {
  project: { id: string; name: string; aliases: string[]; jiraProjects: string[]; githubRepositories: string[]; branchAlias: string };
  owner: string;
  repository: string;
  url: string;
};

type FactProposalPayload = { entityId: string; entityName: string; category: string; text: string };
const aiRelationshipPayloadSchema = z.object({ fromEntityId: z.string().uuid(), relation: z.string().trim().min(1).max(100), toEntityId: z.string().uuid() });
const aiEntityUpdatePayloadSchema = z.object({ entityId: z.string().uuid(), canonicalKey: z.string().trim().min(2).max(240), name: z.string().trim().min(1).max(240), title: z.string().trim().max(500) });
const aiMergePayloadSchema = z.object({ sourceEntityId: z.string().uuid(), targetEntityId: z.string().uuid() });

export class KnowledgeService {
  constructor(private readonly memory: MemoryStore, private readonly projects: ProjectService) {}

  proposeFromText(text: string): KnowledgeProposal | undefined {
    const repository = [
      /^\s*(.+?)(?:'s|’s)\s+(?:main|primary)\s+(?:repo|repository)\s+is\s+(https:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)\/?)\s*[.!]?\s*$/i,
      /^\s*(?:the\s+)?(?:main|primary)\s+(?:repo|repository)\s+(?:for|of)\s+(.+?)\s+is\s+(https:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)\/?)\s*[.!]?\s*$/i,
    ].map((pattern) => pattern.exec(text)).find((match) => match);
    if (repository) {
      const project = this.resolveProject(repository[1]!);
      if (!project) return undefined;
      const owner = repository[3]!;
      const repositoryName = repository[4]!.replace(/\.git$/i, "");
      const url = `https://github.com/${owner}/${repositoryName}`;
      return this.memory.createProposal("repository_relationship", `Remember ${owner}/${repositoryName} as ${project.name}'s main repository?`, {
        project,
        owner,
        repository: repositoryName,
        url,
      } satisfies RepositoryProposalPayload);
    }

    const fact = /^\s*(?:remember\s+that\s+)?(.+?)(?:'s|’s)\s+(.+?)\s+is\s+(.+?)\s*[.!]?\s*$/i.exec(text);
    if (!fact) return undefined;
    const entity = this.memory.resolveAlias(fact[1]!) ?? this.findEntityByName(fact[1]!);
    if (!entity) return undefined;
    const input = factInputSchema.safeParse({ category: fact[2], text: fact[3] });
    if (!input.success) return undefined;
    return this.memory.createProposal("fact", `Remember “${input.data.text}” as ${entity.name}'s ${input.data.category.replaceAll("_", " ")}?`, {
      entityId: entity.id,
      entityName: entity.name,
      ...input.data,
    } satisfies FactProposalPayload);
  }

  createAiProposals(proposals: KnowledgeTriageProposal[]): KnowledgeProposal[] {
    return proposals.map((candidate) => {
      const proposal = knowledgeTriageProposalSchema.parse(candidate);
      const payload = { ...proposal.payload, evidence: proposal.evidence, proposedBy: "ai" };
      if (proposal.kind === "fact") {
        const fact = z.object({ entityId: z.string().uuid(), entityName: z.string().min(1), category: z.string().min(1), text: z.string().min(1) }).parse(proposal.payload);
        if (!this.memory.getEntity(fact.entityId)) throw new Error("AI proposal referenced an unknown Knowledge record.");
      } else if (proposal.kind === "relationship") {
        const relationship = aiRelationshipPayloadSchema.parse(proposal.payload);
        if (!this.memory.getEntity(relationship.fromEntityId) || !this.memory.getEntity(relationship.toEntityId)) throw new Error("AI proposal referenced an unknown Knowledge connection.");
      } else if (proposal.kind === "entity_update") {
        const update = aiEntityUpdatePayloadSchema.parse(proposal.payload);
        if (!this.memory.getEntity(update.entityId)) throw new Error("AI proposal referenced an unknown Knowledge record.");
      } else {
        const merge = aiMergePayloadSchema.parse(proposal.payload);
        const source = this.memory.getEntity(merge.sourceEntityId);
        const target = this.memory.getEntity(merge.targetEntityId);
        if (!source || !target || source.kind !== target.kind) throw new Error("AI merge proposals require two existing records of the same kind.");
      }
      return this.memory.createProposal(proposal.kind, proposal.summary, payload);
    });
  }

  acceptProposal(id: string): MemoryEntity {
    const proposal = this.memory.getProposal(id);
    if (!proposal || proposal.status !== "pending") throw new Error("Knowledge proposal is no longer pending.");
    let target: MemoryEntity;
    if (proposal.kind === "repository_relationship") {
      const payload = proposal.payload as RepositoryProposalPayload;
      let project = this.memory.resolveAlias(payload.project.name) ?? this.findEntityByCanonicalKey(`project:${payload.project.id}`);
      if (!project) {
        project = this.memory.createEntity({ kind: "project", canonicalKey: `project:${payload.project.id}`, name: payload.project.name, data: payload.project });
        payload.project.aliases.forEach((alias) => this.memory.saveAlias(project!.id, alias));
      }
      const key = `${payload.owner}/${payload.repository}`;
      const repositoryEntity = this.findEntityByCanonicalKey(`github:${key.toLowerCase()}`)
        ?? this.memory.createEntity({ kind: "github_repository", canonicalKey: `github:${key.toLowerCase()}`, name: key, data: { owner: payload.owner, repository: payload.repository, url: payload.url } });
      this.memory.saveAlias(repositoryEntity.id, key);
      this.memory.saveFact(project.id, { category: "github_repository", text: key });
      this.memory.saveFact(project.id, { category: "main_repository", text: key });
      this.memory.saveRelationship(project.id, { relation: "has_repository", toEntityId: repositoryEntity.id });
      target = project;
    } else if (proposal.kind === "fact") {
      const payload = proposal.payload as FactProposalPayload;
      target = this.memory.getEntity(payload.entityId) ?? (() => { throw new Error("The proposed knowledge record no longer exists."); })();
      this.memory.saveFact(target.id, { category: payload.category, text: payload.text }, undefined, proposal.payload.proposedBy === "ai" ? "ai" : "user");
    } else if (proposal.kind === "relationship") {
      const payload = aiRelationshipPayloadSchema.parse(proposal.payload);
      target = this.memory.getEntity(payload.fromEntityId) ?? (() => { throw new Error("The proposed Knowledge record no longer exists."); })();
      this.memory.saveRelationship(target.id, { relation: payload.relation, toEntityId: payload.toEntityId }, undefined, "ai");
    } else if (proposal.kind === "entity_update") {
      const payload = aiEntityUpdatePayloadSchema.parse(proposal.payload);
      const current = this.memory.getEntity(payload.entityId) ?? (() => { throw new Error("The proposed Knowledge record no longer exists."); })();
      target = this.memory.updateEntity(payload.entityId, { kind: current.kind, canonicalKey: payload.canonicalKey, name: payload.name, title: payload.title || undefined, data: current.data, mcpExposed: current.mcpExposed }, "ai");
    } else if (proposal.kind === "merge") {
      const payload = aiMergePayloadSchema.parse(proposal.payload);
      target = this.memory.mergeEntities(payload.sourceEntityId, payload.targetEntityId, "ai");
    } else {
      throw new Error("Unsupported knowledge proposal.");
    }
    this.memory.decideProposal(id, "accepted");
    return target;
  }

  rejectProposal(id: string): void { this.memory.decideProposal(id, "rejected"); }

  linkPersonIdentities(fromEntityId: string, toEntityId: string, mcpExposed = false): string {
    const from = this.memory.getEntity(fromEntityId);
    const to = this.memory.getEntity(toEntityId);
    if (!from || !to) throw new Error("Both person identities must exist.");
    if (from.id === to.id) throw new Error("A person identity cannot be linked to itself.");
    if (from.kind !== "person" || to.kind !== "person") throw new Error("Identity links can only connect person records.");

    const existing = this.memory.getEntityDetail(from.id)?.relationships.find(
      (relationship) => relationship.relation === SAME_PERSON_RELATION && relationship.entityId === to.id,
    );
    if (existing) {
      const stored = this.memory.getRelationship(existing.id);
      if (stored && stored.mcpExposed !== mcpExposed) {
        this.memory.saveRelationship(stored.fromEntityId, {
          relation: SAME_PERSON_RELATION,
          toEntityId: stored.toEntityId,
          mcpExposed,
        }, stored.id);
      }
      return existing.id;
    }

    return this.memory.saveRelationship(from.id, {
      relation: SAME_PERSON_RELATION,
      toEntityId: to.id,
      mcpExposed,
    });
  }

  unlinkPersonIdentities(personId: string, relationshipId: string): void {
    const relationship = this.memory.getRelationship(relationshipId);
    if (!relationship || relationship.relation !== SAME_PERSON_RELATION || (relationship.fromEntityId !== personId && relationship.toEntityId !== personId)) {
      throw new Error("Linked identity not found.");
    }
    this.memory.deleteRelationship(relationshipId);
  }

  private resolveProject(name: string) {
    const normalized = name.trim().toLowerCase();
    return this.projects.list().find((project) => project.name.toLowerCase() === normalized || project.aliases.some((alias) => alias.toLowerCase() === normalized));
  }

  private findEntityByName(name: string): MemoryEntity | undefined {
    const normalized = name.trim().toLowerCase();
    return this.memory.listEntities().map(({ id }) => this.memory.getEntity(id)).find((entity) => entity?.name.toLowerCase() === normalized);
  }

  private findEntityByCanonicalKey(canonicalKey: string): MemoryEntity | undefined {
    return this.memory.listEntities().map(({ id }) => this.memory.getEntity(id)).find((entity) => entity?.canonicalKey === canonicalKey);
  }
}
