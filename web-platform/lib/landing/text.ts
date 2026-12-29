export const plural = (count: number, word: string) => `${count.toLocaleString('en-GB')} ${word}${count === 1 ? '' : 's'}`;

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
/** A count that opens a sentence: words up to nine, then figures. */
export const spelled = (count: number) => WORDS[count] ?? count.toLocaleString('en-GB');
