import assert from "node:assert/strict";
import test from "node:test";

import { convert } from "../epub-book.js";
import { includes } from "../helpers.js";

const long = `<p>${"Une phrase du livre. ".repeat(30)}</p>`;
const CSS = ".c { text-align: center; }";

// The centered blocks are callouts. answers gives the titles: text of the callout -> answer.
async function convertPage(html, answers) {
    const requests = [];
    const llm = {
        model: "test",
        checkBudget: () => {},
        askJson: async ({ user }) => {
            if (user.blocks) {
                const labelled = user.blocks.filter(({ id }) => id);

                return {
                    data: {
                        roles: Object.fromEntries(labelled.map(({ id, style }) => [id, style ? "callout" : "normal"])),
                    },
                    cost: 0,
                };
            }

            requests.push(user);

            return {
                data: answers && {
                    titles: Object.fromEntries(
                        user.callouts.map(({ id, text, refused }) => [
                            id,
                            (refused && answers[`${text} (refused)`]) ?? answers[text] ?? null,
                        ]),
                    ),
                },
                cost: 0.001,
            };
        },
    };
    const { texts, report } = await convert(
        { "a.xhtml": `<h1>Chapitre</h1>${html}${long}` },
        [["Chapitre", "a.xhtml"]],
        { css: CSS, llm },
    );

    return { text: texts[0].replaceAll("\u00a0", " "), report, callouts: requests[0]?.callouts ?? [] };
}

test("writes a title that the text around the callout gives", async () => {
    const { text, callouts } = await convertPage(
        '<h2>Partie</h2><p>On le nomme le Scénario primitif[a.] :</p><p class="c">RIEN NE MARCHE</p><p>Suite.</p>',
        { "RIEN NE MARCHE": { title: "Scénario primitif", source: "quoted" } },
    );

    includes(text, "> [!ENCADRÉ] Scénario primitif\n>\n> RIEN NE MARCHE");
    assert.deepEqual(callouts, [
        {
            id: "1",
            text: "RIEN NE MARCHE",
            section: "Partie",
            before: "On le nomme le Scénario primitif :",
            after: "Suite.",
        },
    ]);
});

test("marks a title that is not in the book", async () => {
    const { text, report } = await convertPage('<p>Avant.</p><p class="c">UN</p><p>Entre.</p><p class="c">DEUX</p>', {
        UN: { title: "Le problème", source: "deduced" },
        DEUX: { title: "Loi inventée", source: "quoted" },
    });

    includes(text, "> [!ENCADRÉ|déduit] Le problème\n>\n> UN");
    includes(text, "> [!ENCADRÉ|déduit] Loi inventée\n>\n> DEUX");
    assert.deepEqual(
        report.callout_titles.map(({ is_deduced }) => is_deduced),
        [true, true],
    );
    assert.equal(report.words.added_count, 0);
});

test("keeps the callout without a title when the title repeats it or is missing", async () => {
    const { text } = await convertPage('<p class="c">LE CHAT DORT</p><p>Entre.</p><p class="c">DEUX</p>', {
        "LE CHAT DORT": { title: "Le chat dort", source: "deduced" },
    });

    includes(text, "> [!ENCADRÉ]\n>\n> LE CHAT DORT");
    includes(text, "> [!ENCADRÉ]\n>\n> DEUX");
});

test("gives the label of the same statement in another place of the book", async () => {
    const { text, callouts } = await convertPage(
        '<p>Avant.</p><p class="c">TOUT SYSTÈME CRÉE UN PROBLÈME</p><p>Théorème fondamental :</p><p class="c">TOUT SYSTÈME CRÉE UN PROBLÈME.</p>',
        { "TOUT SYSTÈME CRÉE UN PROBLÈME": { title: "Théorème fondamental", source: "quoted" } },
    );

    assert.deepEqual(callouts[0].names, ["Théorème fondamental :"]);
    includes(text, "> [!ENCADRÉ] Théorème fondamental\n>\n> TOUT SYSTÈME");
});

test("keeps a space between two paragraphs of one callout", async () => {
    const { callouts } = await convertPage('<p class="c">UN</p><p class="c">DEUX</p>', {});

    assert.equal(callouts[0].text, "UN DEUX");
});

test("reports an unusable answer and keeps the callouts", async () => {
    const { text, report } = await convertPage('<p class="c">UN</p>', null);

    includes(text, "> [!ENCADRÉ]\n>\n> UN");
    assert.deepEqual(report.role_errors, ["no usable titles for 1 callouts"]);
});

test("refuses a label that stands above different statements", async () => {
    const { text, callouts } = await convertPage(
        '<p>Corollaire :</p><p class="c">UN CHAT DORT</p><p>Corollaire :</p><p class="c">DEUX CHIENS MANGENT</p><p>Fin.</p><p class="c">UN CHAT DORT.</p>',
        { "UN CHAT DORT": { title: "Corollaire", source: "quoted" } },
    );

    assert.equal(callouts[2].names, undefined);
    includes(text, "> [!ENCADRÉ]\n>\n> UN CHAT DORT\n");
});

test("does not mark a name that stands in the texts", async () => {
    const { text } = await convertPage('<p>Voici la Loi du chat.</p><p class="c">IL DORT</p>', {
        "IL DORT": { title: "Loi du chat", source: "deduced" },
    });

    includes(text, "> [!ENCADRÉ] Loi du chat\n");
});

test("asks again for a title that only introduces the callout", async () => {
    const { text } = await convertPage('<p>Ou du moins :</p><p class="c">IL DORT</p>', {
        "IL DORT": { title: "Ou du moins", source: "quoted" },
        "IL DORT (refused)": { title: "Le repos du chat", source: "deduced" },
    });

    includes(text, "> [!ENCADRÉ|déduit] Le repos du chat\n");
});

test("keeps a name that has a word of introduction", async () => {
    const { text } = await convertPage('<p>Règle du chat :</p><p class="c">IL DORT</p>', {
        "IL DORT": { title: "Règle du chat", source: "quoted" },
    });

    includes(text, "> [!ENCADRÉ] Règle du chat\n");
});

test("refuses a longer introduction", async () => {
    const { text } = await convertPage('<p>To speak precisely:</p><p class="c">IL DORT</p>', {
        "IL DORT": { title: "To speak precisely", source: "quoted" },
        "IL DORT (refused)": { title: "Le repos du chat", source: "deduced" },
    });

    includes(text, "> [!ENCADRÉ|déduit] Le repos du chat\n");
});
