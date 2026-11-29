// Money text hygiene. The sim writes "$41.2k" style amounts into its sentences and the UI writes its own; this
// keeps both consistently "$"-formatted without a doubled sign ("$$5", "-$-5", "$-5", "+-$5", "−-$5").

/** Normalise sign and currency markers around dollar amounts in a sentence. Idempotent. */
export function tidyMoney(text: string): string {
  return text
    .replace(/\$\s*\$+/g, '$')                          // $$5 -> $5
    .replace(/\$\s*([-−])\s*(?=\d)/g, '$1$')            // $-5 -> -$5
    .replace(/([-−+])\s*([-−])\s*\$/g, (_m, a: string, b: string) => (a === '+' ? b : a === b ? a : '−') + '$') // −-$5 -> −$5, +-$5 -> -$5
    .replace(/([-−])\s*([-−])(?=\$)/g, '$1');            // safety net for "--$5"
}
