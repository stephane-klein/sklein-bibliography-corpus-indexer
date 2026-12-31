import * as yaml from "js-yaml";

// A long value stays on one line.
export const dumpYaml = (data) => yaml.dump(data, { lineWidth: -1, noRefs: true });

export const parseYaml = (text) => yaml.load(text);

export const frontmatter = (data) => `---\n${dumpYaml(data)}---`;
