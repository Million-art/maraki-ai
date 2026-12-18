/**
 * Recognises Ethiopian bank / mobile-money receipts in what a user pastes.
 *
 * Users rarely paste just the link: they forward the whole CBE or Telebirr SMS,
 * which wraps the receipt link or transaction number in a paragraph of text.
 * We pull out the part the bank can verify and send only that to the backend.
 */
/** Hosts that serve verifiable receipts (CBE, Dashen, Telebirr). */
const RECEIPT_HOSTS = ['cbe.com.et', 'dashenbanksc.com', 'dashensuperapp.com', 'ethiotelecom.et'];
const URL_RE = /https?:\/\/[^\s<>"']+/gi;
// Telebirr SMS: "...Your transaction number is DFR4ABC12X..."
const TELEBIRR_TXN_RE = /transaction\s*(?:number|no\.?|id)\s*(?:is|:)?\s*([A-Z0-9]{8,14})\b/i;
// CBE reference, e.g. FT2531612WJX
const CBE_FT_RE = /\b(FT[A-Z0-9]{8,14})\b/;
function receiptUrlIn(text) {
    for (const raw of text.match(URL_RE) || []) {
        const url = raw.replace(/[.,;:!?)\]]+$/, '');
        try {
            const host = new URL(url).hostname.toLowerCase();
            if (RECEIPT_HOSTS.some(h => host === h || host.endsWith(`.${h}`)))
                return url;
        }
        catch {
            // not a parsable URL; keep looking
        }
    }
    return null;
}
/**
 * True when the message carries something the bank can verify: a receipt link,
 * a Telebirr transaction number, a CBE FT reference, or a bare CBE "v2-" token.
 * Merely mentioning "Telebirr" or "Dashen" is not enough — that is usually a question.
 */
export function looksLikePaymentReference(text) {
    const t = text.trim();
    if (receiptUrlIn(t))
        return true;
    if (TELEBIRR_TXN_RE.test(t))
        return true;
    if (t.startsWith('v2-') && t.length > 8)
        return true;
    // A bare FT reference on its own (not inside a long sentence)
    return CBE_FT_RE.test(t) && t.split(/\s+/).length <= 3;
}
/**
 * The part of a pasted message to send for verification: the receipt link if there
 * is one, else the transaction / FT number, else the trimmed message itself.
 */
export function extractPaymentReference(text) {
    const t = text.trim();
    const url = receiptUrlIn(t);
    if (url)
        return url;
    const telebirr = t.match(TELEBIRR_TXN_RE);
    if (telebirr)
        return telebirr[1].toUpperCase();
    const ft = t.match(CBE_FT_RE);
    if (ft && t.split(/\s+/).length > 1)
        return ft[1];
    return t;
}
