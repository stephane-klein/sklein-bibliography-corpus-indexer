import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("the packaged skill matches the agent skill", async () => {
    const agentSkill = await read("../.agents/skills/collection-body/SKILL.md");
    const packagedSkill = await read("../packages/cli/skills/collection-body/SKILL.md");

    assert.equal(packagedSkill, agentSkill);
});
