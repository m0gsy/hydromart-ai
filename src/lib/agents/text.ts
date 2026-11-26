// What a person may write into a playbook: the house rules of scripts/repo-rules.mjs (the wording
// "calon mitra", no long dash, no emoji). The wording pattern is written in parts so this file
// does not hold the word it forbids.
const REFUSED = new RegExp('\\binves' + 't(?:or|asi)|[\\u2014\\u2015]|\\p{Extended_Pictographic}', 'iu');

export const breaksHouseRules = (text: string): boolean => REFUSED.test(text);
