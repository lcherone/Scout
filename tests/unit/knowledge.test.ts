import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createScout } from "../../src/app.js";

describe("reviewed knowledge mutations", () => {
  it("proposes a stated main repository and only remembers it after confirmation", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-knowledge-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const result = await scout.query.run("Atlas Demo Store's main repo is https://github.com/example-org/atlas-demo-store");

    expect(result.knowledgeProposal).toMatchObject({ kind: "repository_relationship" });
    expect(scout.memory.listEntities("github_repository")).toHaveLength(0);

    const project = scout.knowledge.acceptProposal(result.knowledgeProposal!.id);
    expect(project.name).toBe("Atlas Demo Store");
    expect(scout.memory.listEntities("github_repository")).toContainEqual(expect.objectContaining({ name: "example-org/atlas-demo-store" }));
    expect(scout.memory.getEntityDetail(project.id)?.facts).toContainEqual(expect.objectContaining({ category: "main_repository", text: "example-org/atlas-demo-store", origin: "manual" }));
    expect(scout.memory.getEntityDetail(project.id)?.relationships).toContainEqual(expect.objectContaining({ relation: "has_repository", entityName: "example-org/atlas-demo-store" }));

    scout.close();
    await rm(root, { recursive: true, force: true });
  });

  it("recognizes a main repository stated with the project after 'for'", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-knowledge-natural-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const result = await scout.query.run("The main repo for Atlas Demo Store is https://github.com/example-org/atlas-demo-store");

    expect(result.plan).toEqual([expect.objectContaining({ id: "knowledge_update", confidence: 1 })]);
    expect(result.knowledgeProposal).toMatchObject({ kind: "repository_relationship" });
    expect(result.entities).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "project", name: "Atlas Demo Store", detail: "project:atlas-demo" }),
      expect.objectContaining({ kind: "github_repository", name: "example-org/atlas-demo-store", detail: "github:example-org/atlas-demo-store" }),
    ]));
    expect(scout.memory.listEntities("github_repository")).toHaveLength(0);

    scout.close();
    await rm(root, { recursive: true, force: true });
  });

  it("supports audited manual record, alias, fact and connection editing", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-knowledge-edit-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const project = scout.memory.createEntity({ kind: "project", canonicalKey: "project:example", name: "Example", data: {} });
    const site = scout.memory.createEntity({ kind: "site", canonicalKey: "site:example-staging", name: "Example staging", data: { url: "https://staging.example.test" } });
    const aliasId = scout.memory.saveAlias(project.id, "example-project");
    const factId = scout.memory.saveFact(project.id, { category: "owner", text: "Delivery team" });
    const relationshipId = scout.memory.saveRelationship(project.id, { relation: "has_site", toEntityId: site.id });

    scout.memory.saveAlias(project.id, "example", aliasId);
    scout.memory.saveFact(project.id, { category: "owner", text: "Platform team" }, factId);
    scout.memory.saveRelationship(project.id, { relation: "primary_site", toEntityId: site.id }, relationshipId);
    const detail = scout.memory.getEntityDetail(project.id)!;
    expect(detail.aliases).toContainEqual(expect.objectContaining({ alias: "example" }));
    expect(detail.facts).toContainEqual(expect.objectContaining({ text: "Platform team", origin: "manual" }));
    expect(detail.relationships).toContainEqual(expect.objectContaining({ relation: "primary_site" }));

    scout.close();
    await rm(root, { recursive: true, force: true });
  });

  it("keeps MCP knowledge private unless each exact item is explicitly exposed", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-mcp-gate-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const project = scout.memory.createEntity({ kind: "project", canonicalKey: "project:private", name: "Private project", data: { secret: "must not cross MCP" } });
    const repository = scout.memory.createEntity({ kind: "github_repository", canonicalKey: "github:example/private", name: "Example/private", data: { privateSourcePayload: true } });
    const aliasId = scout.memory.saveAlias(project.id, "private-project");
    const factId = scout.memory.saveFact(project.id, { category: "main_repository", text: "Example/private" });
    const relationshipId = scout.memory.saveRelationship(project.id, { relation: "has_repository", toEntityId: repository.id });

    expect(scout.memory.getMcpKnowledge(project.id)).toBeUndefined();
    scout.memory.updateEntity(project.id, { ...project, mcpExposed: true });
    expect(scout.memory.getMcpKnowledge(project.canonicalKey)).toEqual(expect.objectContaining({ aliases: [], facts: [], relationships: [] }));

    scout.memory.saveAlias(project.id, "private-project", aliasId, true);
    scout.memory.saveFact(project.id, { category: "main_repository", text: "Example/private", mcpExposed: true }, factId);
    scout.memory.saveRelationship(project.id, { relation: "has_repository", toEntityId: repository.id, mcpExposed: true }, relationshipId);
    const withoutTarget = scout.memory.getMcpKnowledge("private-project")!;
    expect(withoutTarget.aliases).toEqual(["private-project"]);
    expect(withoutTarget.facts).toEqual([{ category: "main_repository", text: "Example/private", origin: "manual" }]);
    expect(withoutTarget.relationships).toEqual([]);
    expect(JSON.stringify(withoutTarget)).not.toContain("must not cross MCP");

    scout.memory.updateEntity(repository.id, { ...repository, mcpExposed: true });
    expect(scout.memory.getMcpKnowledge(project.id)?.relationships).toContainEqual(expect.objectContaining({ relation: "has_repository", entityName: "Example/private" }));
    scout.close();
    await rm(root, { recursive: true, force: true });
  });

  it("links reviewed Jira and GitHub identities bidirectionally without merging their source records", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-person-identities-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const jira = scout.memory.createEntity({ kind: "person", canonicalKey: "person:jira:demo-person", name: "Demo Person", data: { provider: "jira", accountId: "jira-123" } });
    const github = scout.memory.createEntity({ kind: "person", canonicalKey: "person:github:demo-person", name: "demo-person", title: "Demo Person", data: { provider: "github", login: "demo-person" } });

    const relationshipId = scout.knowledge.linkPersonIdentities(jira.id, github.id);
    expect(scout.memory.listEntities("person")).toHaveLength(2);
    expect(scout.memory.getEntityDetail(jira.id)?.relationships).toContainEqual(expect.objectContaining({ id: relationshipId, direction: "outgoing", relation: "same_person_as", entityId: github.id }));
    expect(scout.memory.getEntityDetail(github.id)?.relationships).toContainEqual(expect.objectContaining({ id: relationshipId, direction: "incoming", relation: "same_person_as", entityId: jira.id }));
    expect(scout.knowledge.linkPersonIdentities(github.id, jira.id)).toBe(relationshipId);
    expect(scout.memory.getEntityDetail(jira.id)?.relationships.filter((item) => item.relation === "same_person_as")).toHaveLength(1);

    scout.memory.updateEntity(jira.id, { ...jira, mcpExposed: true });
    scout.memory.updateEntity(github.id, { ...github, mcpExposed: true });
    expect(scout.memory.getMcpKnowledge(jira.id)?.relationships).toEqual([]);
    scout.knowledge.linkPersonIdentities(jira.id, github.id, true);
    expect(scout.memory.getMcpKnowledge(github.id)?.relationships).toContainEqual(expect.objectContaining({ relation: "same_person_as", direction: "incoming", entityId: jira.id }));

    scout.knowledge.unlinkPersonIdentities(github.id, relationshipId);
    expect(scout.memory.getEntityDetail(jira.id)?.relationships).not.toContainEqual(expect.objectContaining({ relation: "same_person_as" }));
    scout.close();
    await rm(root, { recursive: true, force: true });
  });
});
