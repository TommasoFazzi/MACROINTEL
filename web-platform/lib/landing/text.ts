export const plural = (count: number, word: string) => `${count.toLocaleString('en-GB')} ${word}${count === 1 ? '' : 's'}`;

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
/** A count that opens a sentence: words up to nine, then figures. */
export const spelled = (count: number) => WORDS[count] ?? count.toLocaleString('en-GB');

const ENGLISH = /\b(the|of|and|to|in|is|for|with|by|has|are|was)\b/gi;
const ITALIAN = /\b(il|lo|la|gli|di|del|della|che|per|con|una|sono|ha|è)\b/gi;
/** Source summaries are written in Italian by the pipeline: the public pages show only those in English. */
export const isEnglish = (text: string) => (text.match(ENGLISH)?.length ?? 0) > (text.match(ITALIAN)?.length ?? 0);

const SMALL = /^(?:a|an|and|as|at|by|for|in|of|on|or|the|to|vs)$/i;
const ACRONYM = /^(?:US|USA|UK|EU|UN|UAE|AI|AFD|CIA|DPRK|FBI|G7|GCC|IAEA|ICC|IDF|IMF|IRGC|LLM|LNG|NATO|OPEC|BRICS|ASEAN|AUKUS|PRC|WTO)$/;
/** Turns an all-capitals title into title case; any other title is returned as it is. */
export const withoutShouting = (title: string) =>
  /[a-z]/.test(title) || !/[A-Z]{4}/.test(title)
    ? title
    : title.replace(/[A-Z]+(?:['’][A-Z]+)?/g, (word, at: number) => {
        if (at > 0 && SMALL.test(word)) return word.toLowerCase();
        return ACRONYM.test(word) ? word : word[0] + word.slice(1).toLowerCase();
      });
