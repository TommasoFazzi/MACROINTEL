export const plural = (count: number, word: string) => `${count.toLocaleString('en-GB')} ${word}${count === 1 ? '' : 's'}`;

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
/** A count that opens a sentence: words up to nine, then figures. */
export const spelled = (count: number) => WORDS[count] ?? count.toLocaleString('en-GB');

const ENGLISH = /\b(the|of|and|to|in|is|for|with|by|has|are|was)\b/gi;
const ITALIAN = /\b(il|lo|la|gli|di|del|della|che|per|con|una|sono|ha|è)\b/gi;
/** Source summaries are written in Italian by the pipeline: the public pages show only those in English. */
export const isEnglish = (text: string) => (text.match(ENGLISH)?.length ?? 0) > (text.match(ITALIAN)?.length ?? 0);
