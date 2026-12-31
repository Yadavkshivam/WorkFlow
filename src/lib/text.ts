/** The first `max` characters, without half an emoji at the end: that is no character, and Postgres refuses it. */
export const cut = (text: string, max: number) => (text.length > max ? text.slice(0, max).replace(/[\ud800-\udbff]$/, '') : text);
