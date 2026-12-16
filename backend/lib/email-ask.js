// backend/lib/email-ask.js
//
// Deterministic pricing-email-ask append (Macarthur) — code-only safety net.
//
// Background: KB entry 2b3d30aa (REFERENCE, tags ["pricing","quote"]) reaches
// the model intact on every turn ([chat-diag] confirmed 8/8), but REFERENCE
// content is paraphrased by design (system-prompt.js KNOWLEDGE BASE
// BEHAVIOUR: REFERENCE entries "may be paraphrased, summarised, or
// synthesised"). Whether the email-ask clause survives paraphrase is
// therefore inherent sampling variance (5/8 live runs dropped it), not a bug
// — no further KB wording edit closes that gap. This module appends the ask
// programmatically, after generation completes, so it is deterministic and
// independent of what the model produced.
//
// Scope: code only. Does not touch 2b3d30aa, example_messages, or
// hard_guardrails wording — this sits alongside them as a safety net, not a
// replacement.
//
// Same-turn guard, complete asks only (added after the claude-sonnet-5-5
// move): the newer model often writes the whole ask itself, word for word, so
// always appending showed it twice in one reply. The append is now skipped
// when the response already contains a COMPLETE ask: "leave your email" plus
// the team following up, in one sentence (see COMPLETE_ASK_PATTERN). A bare
// or partial mention of "email" still gets the append, which is what the
// removed PR-13 guard below got wrong.
//
// Why the PR-13 guard was removed: an earlier
// version skipped the append when the model's own response text already
// contained the word "email", to avoid a doubled-up ask reading like
// double-dipping. That guard was defeated by the exact failure mode this
// module exists to eliminate: 2b3d30aa's enriched body itself contains the
// word "email", and on a live turn the model's paraphrase produced a
// degraded, incomplete version of the ask (missing "you're welcome to" and
// "with you") that still contained the bare word — the guard matched it,
// concluded an ask was already present, and suppressed the deterministic
// append on the exact turn it was meant to guarantee. A false "already
// asked" from unreliable model output is a functional failure; an
// occasional cosmetic doubled-up ask (model says something ask-like, we
// append the same fixed sentence right after) is not. So when in doubt, this
// module still appends.
//
// Tag-based eligibility (not ID-based): matches any hit tagged "pricing" or
// "quote", so the deferred crowding-candidate backlog rows (pricing-adjacent
// KB entries not yet added) opt in automatically with no code change once
// seeded with the same tags.
//
// "Already asked this session" persistence: no schema migration for a
// dedicated flag column — prior assistant message content is already fetched
// per turn (V1.1 history architecture), so checking it for a complete ask
// (ours or the model's own) is sufficient and avoids a schema change.

const EMAIL_ASK_TAGS = ['pricing', 'quote'];

// Fixed, hardcoded, byte-identical every time it's appended — deliberately
// not model-generated, so it's independent of sampling variance. It matches
// COMPLETE_ASK_PATTERN itself, so it also marks the session as asked.
export const EMAIL_ASK_SENTENCE =
  "If you'd rather not fill in the whole form right now, you're welcome to " +
  'just leave your email here instead and the team can follow up directly ' +
  'with you.';

// A complete ask, in one sentence: leave your email, and the team follows up.
// [^.?!] keeps both halves in the same sentence.
const COMPLETE_ASK_PATTERN =
  /\bleave your email\b[^.?!]*\bteam\b[^.?!]*\bfollow(?:s|ing)? up\b/i;

/**
 * Whether a piece of assistant text already contains a complete email ask.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function containsCompleteEmailAsk(text) {
  return typeof text === 'string' && COMPLETE_ASK_PATTERN.test(text);
}

/**
 * Whether this turn's retrieved KB hits qualify for the pricing email ask.
 *
 * @param {Array} hits - from kb.retrieveKb (this turn's retrieval)
 * @returns {boolean}
 */
export function isEligibleForEmailAsk(hits) {
  if (!Array.isArray(hits)) return false;
  return hits.some(
    h => Array.isArray(h.tags) && h.tags.some(t => EMAIL_ASK_TAGS.includes(t))
  );
}

/**
 * Whether a complete email ask already appears in an earlier assistant
 * message this session, whether appended here or written by the model.
 *
 * @param {Array<{role: string, content: string}>} history - prior turns,
 *   oldest-first (does not include the current turn)
 * @returns {boolean}
 */
export function emailAskAlreadySentThisSession(history) {
  if (!Array.isArray(history)) return false;
  return history.some(
    m => m.role === 'assistant' && containsCompleteEmailAsk(m.content)
  );
}

/**
 * Decide whether to append the deterministic email ask to this turn's
 * response, and produce the pieces the caller needs: the suffix alone (to
 * stream as a final SSE token) and the full combined text (for validation,
 * diagnostics, and persistence — so future emailAskAlreadySentThisSession
 * checks see it in history).
 *
 * @param {object} params
 * @param {Array} params.hits - this turn's retrieved KB hits
 * @param {Array} params.history - prior turns in this session (oldest-first)
 * @param {string} params.responseText - the model's completed response text
 * @returns {{ appended: boolean, suffix: string, text: string }}
 */
export function applyEmailAsk({ hits, history, responseText }) {
  const eligible = isEligibleForEmailAsk(hits);
  const alreadySent = emailAskAlreadySentThisSession(history);

  if (!eligible || alreadySent || containsCompleteEmailAsk(responseText)) {
    return { appended: false, suffix: '', text: responseText };
  }

  const separator = /\s$/.test(responseText) ? '' : ' ';
  const suffix = separator + EMAIL_ASK_SENTENCE;

  return {
    appended: true,
    suffix,
    text: responseText + suffix,
  };
}
