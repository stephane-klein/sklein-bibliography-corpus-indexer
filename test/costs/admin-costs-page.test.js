import assert from "node:assert/strict";
import test from "node:test";

import { load } from "../../src/routes/(private)/admin/costs/+page.server.js";

test("the costs page requires an administrator session", async () => {
    for (const locals of [{}, { user: { id: "user-1", is_admin: false } }]) {
        await assert.rejects(
            () =>
                load({
                    locals,
                    url: new URL("http://localhost/admin/costs/"),
                }),
            (error) => error?.status === 403,
        );
    }
});
