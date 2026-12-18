import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("the packaged skills match the agent skills", async () => {
    for (const name of ["collection-body", "collection-script", "page-content"]) {
        const agentSkill = await read(`../.agents/skills/${name}/SKILL.md`);
        const packagedSkill = await read(`../packages/cli/skills/${name}/SKILL.md`);

        assert.equal(packagedSkill, agentSkill, name);
    }
});
